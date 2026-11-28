"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, dateTime } from "@/lib/api";
import type {
  Conversation,
  Message,
  Notification,
  Provider,
} from "@/lib/types";
import {
  Action,
  ApiForm,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Pagination,
  str,
} from "./ui";
import { ProviderCard } from "./discovery";
import { useWorkspace } from "./workspace";

export function Favorites() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["favorites", page],
    queryFn: () => api<Provider[]>(`/me/favorites?page=${page}&pageSize=12`),
  });
  return (
    <>
      <PageTitle
        title="Favoritos"
        description="Boas conexões para encontrar de novo quando precisar."
      />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="provider-grid">
              {q.data.data.map((p) => (
                <ProviderCard key={p.id} provider={p} removeFavorite />
              ))}
            </div>
          ) : (
            <Empty title="Guarde os profissionais que você gostou">
              <Link href="/buscar" className="btn">
                Explorar profissionais
              </Link>
            </Empty>
          )}
          <Pagination page={page} meta={q.data.meta} onChange={setPage} />
        </>
      )}
    </>
  );
}

export function Notifications() {
  const [page, setPage] = useState(1);
  const [unread, setUnread] = useState(false);
  const q = useQuery({
    queryKey: ["notifications", page, unread],
    queryFn: () =>
      api<Notification[]>(
        `/notifications?page=${page}${unread ? "&unread=true" : ""}`,
      ),
    refetchInterval: 30000,
  });
  return (
    <>
      <PageTitle
        title="Notificações"
        description="As atualizações dos seus serviços, propostas e conversas."
        action={
          <Action path="/notifications/read-all">
            Marcar todas como lidas
          </Action>
        }
      />
      <label className="check">
        <input
          type="checkbox"
          checked={unread}
          onChange={(e) => {
            setUnread(e.target.checked);
            setPage(1);
          }}
        />
        Mostrar apenas não lidas
      </label>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="list">
              {q.data.data.map((n) => (
                <article className="list-row" key={n.id}>
                  <div>
                    <h3>{n.title}</h3>
                    <p className="prose">{n.body}</p>
                    <p>{dateTime(n.createdAt)}</p>
                    <NotificationLink data={n.data} />
                  </div>
                  {!n.readAt && (
                    <Action path={`/notifications/${n.id}/read`}>
                      Marcar como lida
                    </Action>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <Empty title="Tudo em dia por aqui" />
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

function NotificationLink({ data }: { data: Record<string, unknown> }) {
  // Só navegamos para rotas conhecidas. Nunca executamos URLs vindas do conteúdo da notificação.
  const id = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  if (id(data.contractId))
    return (
      <Link className="text-link" href={`/painel/contratos/${data.contractId}`}>
        Ver contratação
      </Link>
    );
  if (id(data.conversationId))
    return (
      <Link
        className="text-link"
        href={`/painel/mensagens?conversa=${data.conversationId}`}
      >
        Ver conversa
      </Link>
    );
  return null;
}

export function Messages() {
  const params = useSearchParams();
  const [selected, setSelected] = useState<number>();
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["conversations", page],
    queryFn: () => api<Conversation[]>(`/conversations?page=${page}`),
    refetchInterval: 15000,
  });
  const id =
    selected ??
    (Number(params.get("conversa")) || undefined) ??
    q.data?.data[0]?.id;
  return (
    <>
      <PageTitle
        title="Mensagens"
        description="Combine os detalhes com quem participa das suas solicitações e contratações."
      />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : q.data.data.length || id ? (
        <>
          <div className="chat-layout">
            <aside className="chat-list">
              {q.data.data.map((c) => (
                <button
                  key={c.id}
                  className={id === c.id ? "active" : ""}
                  onClick={() => setSelected(c.id)}
                >
                  <strong>{c.providerName}</strong>
                  {!!c.unreadCount && (
                    <span className="badge">{c.unreadCount} novas</span>
                  )}
                  <p>{c.lastMessage || "Conversa iniciada"}</p>
                </button>
              ))}
            </aside>
            {id ? (
              <MessageThread key={id} id={id} />
            ) : (
              <Empty title="Selecione uma conversa" />
            )}
          </div>
          <Pagination page={page} meta={q.data.meta} onChange={setPage} />
        </>
      ) : (
        <Empty title="Suas conversas ficam aqui">
          <p>
            Abra uma conversa pela proposta, contratação ou agendamento para
            combinar os detalhes do atendimento.
          </p>
        </Empty>
      )}
    </>
  );
}

function MessageThread({ id }: { id: number }) {
  const { user } = useWorkspace();
  const client = useQueryClient();
  const [body, setBody] = useState("");
  const [readError, setReadError] = useState<unknown>();
  const q = useInfiniteQuery({
    queryKey: ["messages", id],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api<Message[]>(
        `/conversations/${id}/messages?limit=50${pageParam ? `&before=${pageParam}` : ""}`,
      ),
    getNextPageParam: (last) =>
      last.meta?.hasMore ? last.meta.nextBefore : undefined,
    refetchInterval: 5000,
  });
  useEffect(() => {
    if (!q.dataUpdatedAt) return;
    void api(`/conversations/${id}/read`, { method: "POST", body: {} })
      .then(() => {
        void client.invalidateQueries({ queryKey: ["notification-count"] });
        void client.invalidateQueries({ queryKey: ["conversations"] });
      })
      .catch(setReadError);
  }, [id, q.dataUpdatedAt, client]);
  return (
    <section className="chat-main">
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : (
        <div className="chat-messages" aria-label="Mensagens da conversa">
          {q.hasNextPage && (
            <button
              className="text-link"
              onClick={() => q.fetchNextPage()}
              disabled={q.isFetchingNextPage}
            >
              Carregar mensagens anteriores
            </button>
          )}
          {[...q.data.pages]
            .reverse()
            .flatMap((p) => p.data)
            .map((m) => (
              <article
                className={`message ${m.senderUserId === user.id ? "own" : ""}`}
                key={m.id}
              >
                {m.body}
                <small>
                  {m.senderUserId === user.id ? "Você · " : ""}
                  {dateTime(m.createdAt)}
                </small>
              </article>
            ))}
          {!q.data.pages[0].data.length && (
            <p className="muted">Esta conversa está pronta para começar.</p>
          )}
        </div>
      )}
      {readError ? <ErrorNotice error={readError} /> : null}
      <ApiForm
        path={`/conversations/${id}/messages`}
        className="chat-compose"
        submit="Enviar mensagem"
        successMessage={false}
        onSuccess={() => setBody("")}
        build={() => ({ body: body.trim() })}
      >
        <textarea
          name="message"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          minLength={1}
          maxLength={4000}
          placeholder="Escreva sua mensagem…"
          aria-label="Sua mensagem"
          required
        />
      </ApiForm>
    </section>
  );
}

export function AccountSettings() {
  const { user } = useWorkspace();
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () =>
      api<
        {
          id: string;
          userAgent: string;
          lastUsedAt: string;
          current: boolean;
        }[]
      >("/auth/sessions"),
  });
  return (
    <>
      <PageTitle
        title="Minha conta"
        description="Seus dados, sua segurança e suas preferências em um só lugar."
      />
      <div className="two-panel">
        <div>
          <section className="panel">
            <h2>Dados pessoais</h2>
            <p className="muted">
              {user.email} ·{" "}
              {user.emailVerified
                ? "E-mail confirmado"
                : "Confirmação pendente"}
            </p>
            <ApiForm
              path="/auth/me"
              method="PATCH"
              build={(f) => ({ name: str(f, "name"), phone: str(f, "phone") })}
            >
              <Field label="Nome completo">
                <input
                  name="name"
                  autoComplete="name"
                  defaultValue={user.name}
                  minLength={2}
                  maxLength={100}
                  required
                />
              </Field>
              <Field label="Telefone com DDD">
                <input
                  name="phone"
                  autoComplete="tel-national"
                  type="tel"
                  defaultValue={user.phone}
                  required
                />
              </Field>
            </ApiForm>
          </section>
          <section className="panel">
            <h2>{user.hasPassword ? "Alterar senha" : "Definir senha"}</h2>
            <ApiForm
              path="/auth/password/change"
              submit="Salvar nova senha"
              build={(f) => {
                if (f.get("newPassword") !== f.get("confirmPassword"))
                  throw new Error("As senhas precisam ser iguais.");
                return {
                  ...(user.hasPassword
                    ? { currentPassword: String(f.get("currentPassword")) }
                    : {}),
                  newPassword: String(f.get("newPassword")),
                };
              }}
            >
              {user.hasPassword && (
                <Field label="Senha atual">
                  <input
                    type="password"
                    name="currentPassword"
                    autoComplete="current-password"
                    maxLength={128}
                    required
                  />
                </Field>
              )}
              <Field label="Nova senha">
                <input
                  type="password"
                  name="newPassword"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                />
              </Field>
              <Field label="Confirmar nova senha">
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                />
              </Field>
            </ApiForm>
          </section>
        </div>
        <div>
          <section className="panel">
            <h2>Sessões ativas</h2>
            {sessions.isPending ? (
              <Loading />
            ) : sessions.error ? (
              <ErrorNotice error={sessions.error} />
            ) : (
              sessions.data.data.map((s) => (
                <article key={s.id} className="list-row">
                  <div>
                    <h3>
                      {s.current ? "Este dispositivo" : "Outro dispositivo"}
                    </h3>
                    <p>{s.userAgent?.slice(0, 100)}</p>
                    <p>Último uso: {dateTime(s.lastUsedAt)}</p>
                  </div>
                  {!s.current && (
                    <Action path={`/auth/sessions/${s.id}`} method="DELETE">
                      Encerrar
                    </Action>
                  )}
                </article>
              ))
            )}
            <Action
              path="/auth/logout-all"
              confirm="Encerrar o acesso em todos os dispositivos, incluindo este?"
              onSuccess={() => window.location.reload()}
            >
              Sair de todos os dispositivos
            </Action>
          </section>
          <section className="panel">
            <h2>Seus dados</h2>
            <p className="muted">
              Baixe uma cópia dos dados vinculados à sua conta.
            </p>
            <a
              className="btn secondary"
              href="/api/v1/me/privacy/export"
              download="meus-dados-agendafacil.json"
            >
              Exportar meus dados
            </a>
            <p>
              <Link href="/privacidade" className="text-link">
                Como seus dados são utilizados
              </Link>
            </p>
          </section>
          <section className="panel">
            <h2>Oferecer serviços</h2>
            <p className="muted">
              Você pode contratar e trabalhar com esta mesma conta.
            </p>
            <Link href="/painel/profissional" className="btn secondary">
              Minha área profissional
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}

export function ReportForm({
  targetType,
  targetId,
}: {
  targetType: string;
  targetId: number;
}) {
  return (
    <details className="panel">
      <summary>Relatar um problema</summary>
      <ApiForm
        path="/reports"
        submit="Enviar relato"
        build={(f) => ({
          targetType,
          targetId,
          reason: str(f, "reason"),
          details: str(f, "details"),
        })}
      >
        <Field label="Motivo">
          <select name="reason">
            <option value="fraud">Suspeita de fraude</option>
            <option value="abuse">Conduta abusiva</option>
            <option value="inappropriate">Conteúdo inadequado</option>
            <option value="spam">Spam</option>
            <option value="other">Outro motivo</option>
          </select>
        </Field>
        <Field label="Descreva o problema">
          <textarea name="details" maxLength={2000} />
        </Field>
      </ApiForm>
    </details>
  );
}
