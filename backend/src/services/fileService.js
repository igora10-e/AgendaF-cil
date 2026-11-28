import { randomUUID, createHash } from 'node:crypto';
import { HttpError } from '../config/errors.js';
import { keyFor } from '../utils/storage.js';

export const PURPOSES = ['avatar', 'cover', 'portfolio', 'request_attachment', 'service_image', 'verification_document'];
const PRIVATE = new Set(['verification_document', 'request_attachment']);
const PDF_OK = new Set(['verification_document', 'request_attachment']);
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const EXT_ALIASES = { 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'application/pdf': ['pdf'] };

/** Detecta o tipo REAL pelos primeiros bytes (ignora o que o cliente declarou). */
export function sniffMime(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export const fileUrl = (id) => `/api/v1/files/${id}`;
const publicFile = (f) => ({ id: f.id, url: fileUrl(f.id), mimeType: f.mime_type, sizeBytes: f.size_bytes, purpose: f.purpose, visibility: f.visibility, createdAt: f.created_at });

function cleanName(raw) {
  if (!raw) return null;
  const base = String(raw).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(0, 100);
  return base || null;
}

export function createFileService(ctx) {
  const { db } = ctx;
  const storage = () => ctx.storage;

  return {
    publicFile,

    async upload(auth, { purpose, buffer, declaredMime, originalName }) {
      if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(422, 'Envie o arquivo no corpo da requisição.', 'EMPTY_FILE');
      if (buffer.length > ctx.config.maxUploadBytes) throw new HttpError(413, 'Arquivo excede o tamanho máximo.', 'PAYLOAD_TOO_LARGE');
      const mime = sniffMime(buffer);
      if (!mime) throw new HttpError(415, 'Tipo de arquivo não suportado. Use PNG, JPEG, WebP ou PDF.', 'UNSUPPORTED_MEDIA_TYPE');
      if (declaredMime !== mime) throw new HttpError(415, 'O conteúdo do arquivo não corresponde ao Content-Type informado.', 'MIME_MISMATCH');
      if (mime === 'application/pdf' && !PDF_OK.has(purpose)) throw new HttpError(415, 'PDF não é permitido para esta finalidade.', 'UNSUPPORTED_MEDIA_TYPE');
      const name = cleanName(originalName);
      const extension = name?.includes('.') ? name.split('.').pop().toLowerCase() : null;
      if (extension && !EXT_ALIASES[mime].includes(extension)) throw new HttpError(422, 'A extensão do arquivo não corresponde ao conteúdo.', 'EXTENSION_MISMATCH');
      const id = randomUUID();
      const key = keyFor(id, EXT[mime]);
      await storage().put(key, buffer);
      try {
        const row = await db.one(
          `INSERT INTO files(id, owner_user_id, purpose, visibility, mime_type, size_bytes, sha256, storage_key, original_name, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [id, auth.user.id, purpose, PRIVATE.has(purpose) ? 'private' : 'public', mime, buffer.length, createHash('sha256').update(buffer).digest('hex'), key, name, ctx.now()],
        );
        return publicFile(row);
      } catch (error) {
        await storage().delete(key);
        throw error;
      }
    },

    /** Retorna { file, buffer } se o solicitante puder ler; 404 caso contrário (não revela existência). */
    async read(auth, id) {
      const file = await db.one('SELECT * FROM files WHERE id=$1 AND deleted_at IS NULL', [id]);
      if (!file) throw new HttpError(404, 'Arquivo não encontrado.', 'NOT_FOUND');
      if (file.visibility === 'private' && !(await canReadPrivate(auth, file))) throw new HttpError(404, 'Arquivo não encontrado.', 'NOT_FOUND');
      const buffer = await storage().get(file.storage_key);
      if (!buffer) throw new HttpError(404, 'Arquivo não encontrado.', 'NOT_FOUND');
      return { file, buffer };
    },

    async remove(auth, id) {
      const file = await db.one('SELECT * FROM files WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL', [id, auth.user.id]);
      if (!file) throw new HttpError(404, 'Arquivo não encontrado.', 'NOT_FOUND');
      await db.tx(async (t) => {
        if (await t.one('SELECT 1 FROM verifications WHERE document_file_id=$1', [id]))
          throw new HttpError(409, 'Este documento está vinculado a uma verificação e não pode ser removido.', 'FILE_IN_USE');
        await t.query('UPDATE providers SET avatar_file_id=NULL WHERE avatar_file_id=$1', [id]);
        await t.query('UPDATE providers SET cover_file_id=NULL WHERE cover_file_id=$1', [id]);
        await t.query('UPDATE users SET avatar_file_id=NULL WHERE avatar_file_id=$1', [id]);
        await t.query('DELETE FROM portfolio_items WHERE file_id=$1', [id]);
        await t.query('DELETE FROM service_images WHERE file_id=$1', [id]);
        await t.query('DELETE FROM request_attachments WHERE file_id=$1', [id]);
        await t.query('UPDATE files SET deleted_at=$2 WHERE id=$1', [id, ctx.now()]);
      });
      await storage().delete(file.storage_key);
    },
  };

  async function canReadPrivate(auth, file) {
    if (!auth) return false;
    if (file.owner_user_id === auth.user.id) return true;
    if (file.purpose === 'verification_document') return auth.permissions.has('admin:verifications');
    if (file.purpose === 'request_attachment') {
      // Anexo de solicitação: o cliente dono da solicitação e prestadores (que precisam ver a oportunidade).
      const linked = await db.one(
        `SELECT r.customer_user_id FROM request_attachments a JOIN service_requests r ON r.id=a.request_id WHERE a.file_id=$1`,
        [file.id],
      );
      if (!linked) return false;
      if (linked.customer_user_id === auth.user.id) return true;
      // Prestador: precisa ser membro ativo de um prestador com proposta nessa solicitação, ou a
      // solicitação deve estar aberta e dentro da categoria/localidade que ele atende.
      const allowed = await db.one(
        `SELECT 1 FROM request_attachments a
           JOIN service_requests r ON r.id=a.request_id
           JOIN provider_members m ON m.user_id=$2 AND m.status='active'
             AND (m.role IN ('owner','manager') OR 'requests' = ANY(m.permissions) OR 'proposals' = ANY(m.permissions))
           JOIN providers p ON p.id=m.provider_id AND p.status='active'
          WHERE a.file_id=$1 AND (
            EXISTS (SELECT 1 FROM proposals pr WHERE pr.request_id=r.id AND pr.provider_id=p.id)
            OR (r.status='open' AND r.expires_at > $3 AND (
                 p.category_id = r.category_id
                 OR EXISTS (SELECT 1 FROM services s WHERE s.provider_id=p.id AND s.active
                              AND s.category_id = r.category_id))))
          LIMIT 1`,
        [file.id, auth.user.id, ctx.now()],
      );
      return Boolean(allowed);
    }
    return false;
  }
}
