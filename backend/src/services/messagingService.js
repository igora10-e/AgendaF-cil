import { HttpError, notFound } from '../config/errors.js';
import { offset } from '../validators/common.js';
import { notifyUser } from './outboxService.js';

const hourBucket = (date) => date.toISOString().slice(0, 13);

export function createMessagingService(ctx) {
  const { db } = ctx;

  /** Carrega a conversa e o lado do usuário; terceiros recebem 404 (anti-IDOR). */
  async function access(q, id, userId) {
    const conv = await q.one(
      `SELECT c.*, (c.customer_user_id=$2) AS is_customer,
         EXISTS (SELECT 1 FROM provider_members m WHERE m.provider_id=c.provider_id AND m.user_id=$2 AND m.status='active'
              AND (m.role IN ('owner','manager') OR m.permissions && ARRAY['requests','proposals','appointments']::text[])) AS is_member
       FROM conversations c WHERE c.id=$1`,
      [id, userId],
    );
    if (!conv || (!conv.is_customer && !conv.is_member)) throw notFound('Conversa');
    return conv;
  }

  /** Determina o cliente legítimo do vínculo; null se o usuário não tem relação legítima. */
  async function resolveCustomer(q, user, data) {
    const member = await q.one(
      "SELECT 1 FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active'",
      [data.providerId, user.id],
    );
    const provider = await q.one("SELECT id FROM providers WHERE id=$1 AND status='active'", [data.providerId]);
    if (!provider) return null;
    let link;
    if (data.requestId) {
      link = await q.one(
        `SELECT r.customer_user_id FROM service_requests r
         WHERE r.id=$1 AND EXISTS (SELECT 1 FROM proposals p WHERE p.request_id=r.id AND p.provider_id=$2)`,
        [data.requestId, data.providerId],
      );
    } else if (data.contractId) {
      link = await q.one('SELECT customer_user_id FROM contracts WHERE id=$1 AND provider_id=$2', [data.contractId, data.providerId]);
    } else {
      link = await q.one(
        'SELECT customer_user_id FROM appointments WHERE id=$1 AND provider_id=$2 AND customer_user_id IS NOT NULL',
        [data.appointmentId, data.providerId],
      );
    }
    if (!link) return null;
    const customerId = link.customer_user_id;
    if (member) return customerId === user.id ? null : customerId; // prestador abrindo conversa
    return customerId === user.id ? customerId : null; // cliente abrindo conversa
  }

  async function notifyOtherSide(t, conv, senderId, message) {
    const dedupe = (userId) => `msg:${conv.id}:${hourBucket(ctx.now())}:u${userId}`;
    const payload = {
      type: 'message.new',
      title: 'Nova mensagem',
      body: 'Você recebeu uma nova mensagem na plataforma.',
      data: { conversationId: conv.id, messageId: message.id },
    };
    if (conv.customer_user_id !== senderId) {
      await notifyUser(t, ctx, conv.customer_user_id, { ...payload, dedupeKey: dedupe(conv.customer_user_id) });
    } else {
      const members = await t.many("SELECT user_id FROM provider_members WHERE provider_id=$1 AND status='active'", [conv.provider_id]);
      for (const m of members)
        if (m.user_id !== senderId) await notifyUser(t, ctx, m.user_id, { ...payload, dedupeKey: dedupe(m.user_id) });
    }
  }

  return {
    async open(user, data, res) {
      const customerId = await resolveCustomer(db, user, data);
      if (!customerId) throw notFound('Vínculo para conversa');
      const key = [customerId, data.providerId, data.requestId ?? null, data.contractId ?? null, data.appointmentId ?? null];
      const created = await db.one(
        `INSERT INTO conversations(customer_user_id, provider_id, request_id, contract_id, appointment_id, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (customer_user_id, provider_id, COALESCE(request_id,0), COALESCE(contract_id,0), COALESCE(appointment_id,0))
         DO NOTHING RETURNING id`,
        [...key, ctx.now()],
      );
      res.status(created ? 201 : 200);
      const id =
        created?.id ??
        (
          await db.one(
            `SELECT id FROM conversations WHERE customer_user_id=$1 AND provider_id=$2 AND COALESCE(request_id,0)=COALESCE($3,0)
               AND COALESCE(contract_id,0)=COALESCE($4,0) AND COALESCE(appointment_id,0)=COALESCE($5,0)`,
            key,
          )
        ).id;
      return this.get(user, id);
    },

    async get(user, id) {
      const conv = await access(db, id, user.id);
      const { is_customer, is_member, ...rest } = conv;
      return {
        id: rest.id,
        providerId: rest.provider_id,
        customerUserId: rest.customer_user_id,
        requestId: rest.request_id,
        contractId: rest.contract_id,
        appointmentId: rest.appointment_id,
        createdAt: rest.created_at,
        lastMessageAt: rest.last_message_at,
        side: is_customer ? 'customer' : 'provider',
      };
    },

    async list(user, { page, pageSize }) {
      const where = `(c.customer_user_id=$1 OR c.provider_id IN (SELECT provider_id FROM provider_members WHERE user_id=$1 AND status='active'))`;
      const total = (await db.one(`SELECT count(*)::int n FROM conversations c WHERE ${where}`, [user.id])).n;
      const rows = await db.many(
        `SELECT c.id, c.provider_id AS "providerId", c.customer_user_id AS "customerUserId", c.request_id AS "requestId",
           c.contract_id AS "contractId", c.appointment_id AS "appointmentId", c.last_message_at AS "lastMessageAt",
           (c.customer_user_id=$1) AS "asCustomer", pr.display_name AS "providerName",
           (SELECT m.body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS "lastMessage",
           (SELECT count(*)::int FROM messages m WHERE m.conversation_id=c.id AND m.read_at IS NULL AND
              ((c.customer_user_id=$1::bigint AND m.sender_user_id IS DISTINCT FROM $1::bigint) OR (c.customer_user_id<>$1::bigint AND m.sender_user_id=c.customer_user_id))) AS "unreadCount"
         FROM conversations c JOIN providers pr ON pr.id=c.provider_id WHERE ${where}
         ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC LIMIT $2 OFFSET $3`,
        [user.id, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },

    async messages(user, id, { before, limit }) {
      await access(db, id, user.id);
      const rows = await db.many(
        `SELECT id, sender_user_id AS "senderUserId", body, read_at AS "readAt", created_at AS "createdAt"
         FROM messages WHERE conversation_id=$1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3`,
        [id, before ?? null, limit + 1],
      );
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit).reverse();
      return { rows: page, hasMore, nextBefore: hasMore ? page[0].id : null };
    },

    async send(user, id, body) {
      return db.tx(async (t) => {
        const conv = await t.one('SELECT * FROM conversations WHERE id=$1 FOR UPDATE', [id]);
        if (!conv) throw notFound('Conversa');
        await access(t, id, user.id);
        const provider = await t.one('SELECT status FROM providers WHERE id=$1', [conv.provider_id]);
        if (provider.status === 'suspended')
          throw new HttpError(403, 'Este prestador está suspenso.', 'PROVIDER_SUSPENDED');
        const now = ctx.now();
        const message = await t.one(
          `INSERT INTO messages(conversation_id, sender_user_id, body, created_at) VALUES ($1,$2,$3,$4)
           RETURNING id, sender_user_id AS "senderUserId", body, read_at AS "readAt", created_at AS "createdAt"`,
          [id, user.id, body, now],
        );
        await t.query('UPDATE conversations SET last_message_at=$2 WHERE id=$1', [id, now]);
        await notifyOtherSide(t, conv, user.id, message);
        return message;
      });
    },

    async markRead(user, id) {
      const conv = await access(db, id, user.id);
      const result = await db.query(
        conv.is_customer
          ? 'UPDATE messages SET read_at=$2 WHERE conversation_id=$1 AND read_at IS NULL AND sender_user_id IS DISTINCT FROM $3'
          : 'UPDATE messages SET read_at=$2 WHERE conversation_id=$1 AND read_at IS NULL AND sender_user_id = $3',
        conv.is_customer ? [id, ctx.now(), user.id] : [id, ctx.now(), conv.customer_user_id],
      );
      return { marked: result.rowCount };
    },

    // ===== Notificações internas =====
    async notifications(user, { unread, page, pageSize }) {
      const where = "user_id=$1 AND ($2::boolean IS NULL OR (read_at IS NULL) = $2)";
      const flag = unread === undefined ? null : unread === 'true';
      const total = (await db.one(`SELECT count(*)::int n FROM notifications WHERE ${where}`, [user.id, flag])).n;
      const rows = await db.many(
        `SELECT id, type, title, body, data, read_at AS "readAt", created_at AS "createdAt" FROM notifications
         WHERE ${where} ORDER BY id DESC LIMIT $3 OFFSET $4`,
        [user.id, flag, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },
    async unreadCount(user) {
      return { count: (await db.one('SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [user.id])).n };
    },
    async readNotification(user, id) {
      const row = await db.one(
        'UPDATE notifications SET read_at=COALESCE(read_at,$3) WHERE id=$1 AND user_id=$2 RETURNING id, read_at AS "readAt"',
        [id, user.id, ctx.now()],
      );
      if (!row) throw notFound('Notificação');
      return row;
    },
    async readAllNotifications(user) {
      const result = await db.query('UPDATE notifications SET read_at=$2 WHERE user_id=$1 AND read_at IS NULL', [user.id, ctx.now()]);
      return { marked: result.rowCount };
    },
  };
}
