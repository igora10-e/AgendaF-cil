"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, money, dateTime, today, can } from "@/lib/api";
import type { Contract, Proposal, ServiceRequest } from "@/lib/types";
import {
  Action,
  ApiForm,
  Badge,
  CategorySelect,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Pagination,
  num,
  str,
  upload,
} from "./ui";
import { useWorkspace } from "./workspace";
import { ReportForm } from "./account";

export function Overview({ professional = false }: { professional?: boolean }) {
  const { user, provider, providerId } = useWorkspace();
  const requestPath = professional
    ? `/opportunities?providerId=${providerId}&pageSize=3`
    : "/requests?status=open&pageSize=3";
  const requests = useQuery({
    queryKey: [requestPath],
    queryFn: () => api<ServiceRequest[]>(requestPath),
    enabled: !professional || can(provider, "requests"),
  });
  const contracts = useQuery({
    queryKey: ["/contracts?status=in_progress&pageSize=1"],
    queryFn: () => api<Contract[]>("/contracts?status=in_progress&pageSize=1"),
  });
  const appointmentsPath = professional
    ? `/providers/${providerId}/appointments?status=confirmed&pageSize=1`
    : "/appointments/mine?status=confirmed&pageSize=1";
  const appointments = useQuery({
    queryKey: [appointmentsPath],
    queryFn: () => api<unknown[]>(appointmentsPath),
    enabled: !professional || can(provider, "appointments"),
  });
  return (
    <>
      <PageTitle
        eyebrow={
          professional ? "SEU NEGÓCIO, MAIS ORGANIZADO" : "BEM-VINDO À SUA ÁREA"
        }
        title={`Olá, ${user.name.split(" ")[0]}.`}
        description={
          professional
            ? "Acompanhe as oportunidades e cuide dos seus atendimentos."
            : "Do primeiro orçamento ao serviço concluído, acompanhe tudo por aqui."
        }
        action={
          <Link
            className="btn"
            href={
              professional
                ? "/painel/profissional/servicos"
                : "/painel/solicitacoes/nova"
            }
          >
            {professional ? "Gerenciar serviços" : "Solicitar um serviço"}
          </Link>
        }
      />
      <div className="welcome">
        <div>
          <h2>
            {professional
              ? "Seu próximo trabalho pode estar aqui."
              : "O que podemos facilitar hoje?"}
          </h2>
          <p>
            {professional
              ? "Mantenha suas especialidades e região de atendimento atualizadas para encontrar solicitações compatíveis."
              : "Descreva o que precisa, receba propostas e escolha com tranquilidade."}
          </p>
        </div>
        <Link
          href={professional ? "/painel/profissional/oportunidades" : "/buscar"}
          className="btn secondary"
        >
          {professional ? "Ver oportunidades" : "Explorar profissionais"}
        </Link>
      </div>
      <div className="metric-grid">
        {[
          {
            title: professional
              ? "Oportunidades compatíveis"
              : "Solicitações abertas",
            q: requests,
            href: professional
              ? "/painel/profissional/oportunidades"
              : "/painel/solicitacoes",
          },
          {
            title: "Contratos em andamento · minha conta",
            q: contracts,
            href: "/painel/contratos",
          },
          {
            title: "Agendamentos confirmados",
            q: appointments,
            href: professional
              ? "/painel/profissional/agenda"
              : "/painel/agenda",
          },
        ].map(({ title, q, href }) => (
          <Link key={title} href={href} className="metric">
            <p>{title}</p>
            <strong>
              {q.isError ? "Indisponível" : (q.data?.meta?.total ?? "—")}
            </strong>
          </Link>
        ))}
      </div>
      <div className="section-head">
        <h2 className="section-title">
          {professional
            ? "Oportunidades recentes"
            : "Suas solicitações abertas"}
        </h2>
      </div>
      {professional && !can(provider, "requests") ? (
        <Empty title="Seu acesso não permite consultar oportunidades neste perfil" />
      ) : requests.error ? (
        <ErrorNotice error={requests.error} retry={() => requests.refetch()} />
      ) : requests.isPending ? (
        <Loading />
      ) : requests.data?.data.length ? (
        <div className="list">
          {requests.data.data.map((r) => (
            <RequestRow key={r.id} request={r} opportunity={professional} />
          ))}
        </div>
      ) : (
        <Empty
          title={
            professional
              ? "Nenhuma oportunidade no momento"
              : "Sua primeira solicitação começa aqui"
          }
        >
          <p>
            {professional
              ? "Confira os serviços e áreas de atendimento cadastrados."
              : "Publique os detalhes do serviço que você precisa para começar a receber propostas."}
          </p>
        </Empty>
      )}
    </>
  );
}

export function RequestRow({
  request: r,
  opportunity = false,
}: {
  request: ServiceRequest;
  opportunity?: boolean;
}) {
  return (
    <article className="list-row">
      <div className="row-main">
        <h3>{r.title}</h3>
        <p>
          {r.categoryName} · {r.city}, {r.state}
        </p>
        {opportunity && r.customerName && <p>Solicitante: {r.customerName}</p>}
        <p>
          {r.description.slice(0, 140)}
          {r.description.length > 140 ? "…" : ""}
        </p>
      </div>
      <div className="row-actions">
        <Badge status={r.status} />
        <Link
          className="btn secondary"
          href={
            opportunity
              ? `/painel/profissional/oportunidades/${r.id}`
              : `/painel/solicitacoes/${r.id}`
          }
        >
          {opportunity ? "Ver oportunidade" : "Acompanhar"}
        </Link>
      </div>
    </article>
  );
}

export function RequestsList({
  opportunities = false,
}: {
  opportunities?: boolean;
}) {
  const { provider, providerId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const path = opportunities
    ? `/opportunities?providerId=${providerId}&page=${page}`
    : `/requests?page=${page}${status ? `&status=${status}` : ""}`;
  const q = useQuery({
    queryKey: [path],
    queryFn: () => api<ServiceRequest[]>(path),
    enabled: !opportunities || can(provider, "requests"),
  });
  return (
    <>
      <PageTitle
        title={opportunities ? "Oportunidades" : "Minhas solicitações"}
        description={
          opportunities
            ? "Serviços compatíveis com suas especialidades e região de atendimento."
            : "Acompanhe os pedidos que você publicou e compare as propostas recebidas."
        }
        action={
          !opportunities && (
            <Link className="btn" href="/painel/solicitacoes/nova">
              Nova solicitação
            </Link>
          )
        }
      />
      {!opportunities && (
        <div className="filters">
          <Field label="Situação">
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Todas</option>
              <option value="open">Abertas</option>
              <option value="awarded">Contratadas</option>
              <option value="in_progress">Em andamento</option>
              <option value="completed">Concluídas</option>
              <option value="cancelled">Canceladas</option>
              <option value="expired">Expiradas</option>
            </select>
          </Field>
        </div>
      )}
      {opportunities && !can(provider, "requests") ? (
        <Empty title="Sem acesso às oportunidades neste perfil" />
      ) : q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="list">
              {q.data.data.map((r) => (
                <RequestRow
                  key={r.id}
                  request={r}
                  opportunity={opportunities}
                />
              ))}
            </div>
          ) : (
            <Empty
              title={
                opportunities
                  ? "Nenhuma oportunidade disponível"
                  : "Nenhuma solicitação encontrada"
              }
            />
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

export function NewRequest() {
  const params = useSearchParams();
  const router = useRouter();
  return (
    <>
      <PageTitle
        eyebrow="CONTE COM QUEM ENTENDE"
        title="De que serviço você precisa?"
        description="Conte os detalhes para que profissionais compatíveis possam preparar boas propostas."
      />
      <section className="panel">
        <ApiForm
          path="/requests"
          idempotent
          submit="Publicar solicitação"
          onSuccess={(data) =>
            router.push(`/painel/solicitacoes/${(data as ServiceRequest).id}`)
          }
          build={async (f) => {
            const data: Record<string, unknown> = {
              title: str(f, "title"),
              description: str(f, "description"),
              categoryId: num(f, "categoryId"),
              city: str(f, "city"),
              state: str(f, "state").toUpperCase(),
              region: str(f, "region"),
              modality: str(f, "modality"),
            };
            if (str(f, "desiredDate")) data.desiredDate = str(f, "desiredDate");
            if (str(f, "budgetMin"))
              data.budgetMinCents = Math.round(num(f, "budgetMin") * 100);
            if (str(f, "budgetMax"))
              data.budgetMaxCents = Math.round(num(f, "budgetMax") * 100);
            const files = f
              .getAll("attachments")
              .filter(
                (entry): entry is File =>
                  entry instanceof File && entry.size > 0,
              );
            if (files.length > 10)
              throw new Error("Envie até 10 arquivos por solicitação.");
            if (files.length) {
              const ids: string[] = [];
              for (const file of files)
                ids.push(await upload(file, "request_attachment"));
              data.attachmentFileIds = ids;
            }
            return data;
          }}
        >
          <Field label="Título do serviço">
            <input
              name="title"
              defaultValue={params.get("title") ?? ""}
              minLength={5}
              maxLength={120}
              placeholder="Ex.: Instalação de luminárias na sala"
              required
            />
          </Field>
          <Field label="Categoria e especialidade">
            <CategorySelect defaultValue={params.get("categoryId") ?? ""} />
          </Field>
          <Field
            label="Descreva o que precisa"
            hint="Inclua o contexto, o tamanho do trabalho e os detalhes que ajudam a preparar o orçamento."
          >
            <textarea
              name="description"
              minLength={10}
              maxLength={4000}
              required
            />
          </Field>
          <div className="two-col">
            <Field label="Cidade">
              <input
                name="city"
                minLength={2}
                maxLength={100}
                autoComplete="address-level2"
                required
              />
            </Field>
            <Field label="Estado (UF)">
              <input
                name="state"
                maxLength={2}
                minLength={2}
                autoComplete="address-level1"
                pattern="[A-Za-z]{2}"
                placeholder="SP"
                required
              />
            </Field>
          </div>
          <Field
            label="Fotos ou documentos (opcional)"
            hint="Até 10 arquivos de 5 MB. Acesso restrito aos participantes e profissionais compatíveis."
          >
            <input
              type="file"
              name="attachments"
              multiple
              accept="image/png,image/jpeg,image/webp,application/pdf"
            />
          </Field>
          <Field label="Bairro ou região (opcional)">
            <input name="region" maxLength={100} />
          </Field>
          <div className="two-col">
            <Field label="Como será o atendimento">
              <select name="modality">
                <option value="home">Em domicílio</option>
                <option value="presential">No local do profissional</option>
                <option value="remote">On-line</option>
              </select>
            </Field>
            <Field label="Data desejada (opcional)">
              <input type="date" name="desiredDate" min={today()} />
            </Field>
          </div>
          <div className="two-col">
            <Field label="Orçamento mínimo em R$ (opcional)">
              <input
                name="budgetMin"
                type="number"
                min="0"
                max="1000000"
                step="0.01"
              />
            </Field>
            <Field label="Orçamento máximo em R$ (opcional)">
              <input
                name="budgetMax"
                type="number"
                min="0"
                max="1000000"
                step="0.01"
              />
            </Field>
          </div>
          <p className="notice">
            A solicitação será compartilhada com profissionais compatíveis.
            Publicar um pedido não contrata o serviço; você escolhe após
            comparar as propostas.
          </p>
        </ApiForm>
      </section>
    </>
  );
}

function OpportunityRequester({
  name,
  photoUrl,
  location,
}: {
  name: string;
  photoUrl?: string | null;
  location: string;
}) {
  const [failedPhoto, setFailedPhoto] = useState<string>();
  return (
    <section className="panel" aria-labelledby="opportunity-requester">
      <h2 id="opportunity-requester">Solicitante</h2>
      <div className="flex items-center gap-4">
        {photoUrl && failedPhoto !== photoUrl ? (
          <Image
            className="avatar"
            src={photoUrl}
            width={66}
            height={66}
            alt=""
            unoptimized
            onError={() => setFailedPhoto(photoUrl)}
          />
        ) : (
          <span className="avatar" aria-hidden="true">
            {Array.from(name)[0]?.toLocaleUpperCase("pt-BR")}
          </span>
        )}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <strong>{name}</strong>
          <p className="muted text-sm">Cliente do AgendaFácil</p>
          <p className="muted text-sm">{location}</p>
        </div>
      </div>
    </section>
  );
}

export function RequestDetail({
  id,
  opportunity = false,
}: {
  id: string;
  opportunity?: boolean;
}) {
  const { provider, providerId } = useWorkspace();
  const router = useRouter();
  const path = opportunity
    ? `/opportunities/${id}?providerId=${providerId}`
    : `/requests/${id}`;
  const q = useQuery({
    queryKey: [path],
    queryFn: () => api<ServiceRequest>(path),
    enabled: !opportunity || can(provider, "requests"),
  });
  const proposals = useQuery({
    queryKey: [`/requests/${id}/proposals`],
    queryFn: () => api<Proposal[]>(`/requests/${id}/proposals`),
    enabled: !opportunity && !!q.data,
  });
  if (opportunity && !can(provider, "requests"))
    return <Empty title="Selecione um perfil com acesso às oportunidades" />;
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} retry={() => q.refetch()} />;
  const r = q.data.data;
  return (
    <>
      <PageTitle
        eyebrow={r.categoryName}
        title={r.title}
        description={`Solicitação #${r.id} · ${r.city}, ${r.state}`}
        action={<Badge status={r.status} />}
      />
      {opportunity && r.customerName && (
        <OpportunityRequester
          name={r.customerName}
          photoUrl={r.customerPhotoUrl}
          location={`${r.city}, ${r.state}`}
        />
      )}
      <div className="panel">
        <h2>O que precisa ser feito</h2>
        <p className="prose">{r.description}</p>
        {!!r.attachments?.length && (
          <div>
            <h2>Arquivos da solicitação</h2>
            {r.attachments.map((file, i) => (
              <p key={file.id}>
                <a
                  className="text-link"
                  href={`/api/v1/files/${encodeURIComponent(file.id)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Abrir arquivo {i + 1}
                </a>
              </p>
            ))}
          </div>
        )}
        <dl className="detail-summary">
          <div>
            <dt>Atendimento</dt>
            <dd>
              {{
                home: "Em domicílio",
                presential: "No local",
                remote: "On-line",
              }[r.modality] ?? r.modality}
            </dd>
          </div>
          <div>
            <dt>Data desejada</dt>
            <dd>
              {r.desiredDate
                ? r.desiredDate.split("-").reverse().join("/")
                : "A combinar"}
            </dd>
          </div>
          <div>
            <dt>Orçamento informado</dt>
            <dd>
              {r.budgetMinCents != null || r.budgetMaxCents != null
                ? `${r.budgetMinCents != null ? money(r.budgetMinCents) : "—"} a ${r.budgetMaxCents != null ? money(r.budgetMaxCents) : "a combinar"}`
                : "A combinar"}
            </dd>
          </div>
        </dl>
        {!opportunity && r.status === "open" && (
          <Action
            path={`/requests/${id}/cancel`}
            confirm="Cancelar esta solicitação? Você não receberá novas propostas."
          >
            Cancelar solicitação
          </Action>
        )}
      </div>
      {opportunity ? (
        <div className="panel">
          <h2>Prepare sua proposta</h2>
          {can(provider, "proposals") ? (
            <ProposalForm
              requestId={id}
              providerId={providerId!}
              onSuccess={() => router.push("/painel/profissional/propostas")}
            />
          ) : (
            <p>Seu acesso neste perfil não permite enviar propostas.</p>
          )}
        </div>
      ) : (
        <section>
          <div className="section-head">
            <h2 className="section-title">Propostas recebidas</h2>
            <p className="muted text-sm">Compare valor, prazo e condições.</p>
          </div>
          {proposals.isPending ? (
            <Loading />
          ) : proposals.error ? (
            <ErrorNotice error={proposals.error} />
          ) : proposals.data?.data.length ? (
            proposals.data.data.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                requestOpen={r.status === "open"}
              />
            ))
          ) : (
            <Empty title="Aguardando as primeiras propostas">
              <p>
                Os profissionais compatíveis poderão enviar suas condições por
                aqui.
              </p>
            </Empty>
          )}
        </section>
      )}
    </>
  );
}

export function ProposalForm({
  requestId,
  providerId,
  proposal,
  onSuccess,
}: {
  requestId: string;
  providerId: number;
  proposal?: Proposal;
  onSuccess?: () => void;
}) {
  return (
    <ApiForm
      path={
        proposal
          ? `/proposals/${proposal.id}`
          : `/requests/${requestId}/proposals`
      }
      method={proposal ? "PATCH" : "POST"}
      idempotent={!proposal}
      submit={proposal ? "Atualizar proposta" : "Enviar proposta"}
      onSuccess={onSuccess}
      build={(f) => ({
        ...(proposal ? {} : { providerId }),
        priceCents: Math.round(num(f, "price") * 100),
        executionDays: num(f, "executionDays"),
        conditions: str(f, "conditions"),
      })}
    >
      <div className="two-col">
        <Field label="Valor proposto (R$)">
          <input
            type="number"
            name="price"
            min="0.01"
            max="1000000"
            step="0.01"
            defaultValue={proposal ? proposal.priceCents / 100 : ""}
            required
          />
        </Field>
        <Field label="Prazo de execução (dias)">
          <input
            type="number"
            name="executionDays"
            min="1"
            max="730"
            defaultValue={proposal?.executionDays ?? ""}
            required
          />
        </Field>
      </div>
      <Field label="Condições e detalhes">
        <textarea
          name="conditions"
          maxLength={2000}
          defaultValue={proposal?.conditions ?? ""}
        />
      </Field>
      <p className="muted text-sm">
        A proposta pode ser aceita pelo cliente enquanto estiver válida.
        Confirme com ele os detalhes e o horário de atendimento.
      </p>
    </ApiForm>
  );
}

function ProposalCard({
  proposal: p,
  requestOpen,
}: {
  proposal: Proposal;
  requestOpen: boolean;
}) {
  const router = useRouter();
  return (
    <article className="panel">
      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <h2>{p.providerName}</h2>
          <Link className="text-link" href={`/profissionais/${p.providerSlug}`}>
            Ver perfil e avaliações
          </Link>
        </div>
        <Badge status={p.status} />
      </div>
      <dl className="detail-summary">
        <div>
          <dt>Valor da proposta</dt>
          <dd>{money(p.priceCents)}</dd>
        </div>
        <div>
          <dt>Prazo de execução</dt>
          <dd>{p.executionDays} dias</dd>
        </div>
        <div>
          <dt>Validade</dt>
          <dd>{dateTime(p.validUntil)}</dd>
        </div>
      </dl>
      <p className="prose">{p.conditions || "Sem condições adicionais."}</p>
      <div className="row-actions">
        {requestOpen && p.status === "sent" && (
          <>
            <Action
              path={`/proposals/${p.id}/accept`}
              confirm={`Contratar por ${money(p.priceCents)}? As demais propostas serão recusadas.`}
              onSuccess={() => router.push("/painel/contratos")}
            >
              Aceitar proposta
            </Action>
            <Action
              path={`/proposals/${p.id}/reject`}
              confirm="Recusar esta proposta?"
            >
              Recusar
            </Action>
          </>
        )}
        <StartConversation providerId={p.providerId} requestId={p.requestId} />
      </div>
    </article>
  );
}

export function StartConversation({
  providerId,
  requestId,
  contractId,
  appointmentId,
}: {
  providerId: number;
  requestId?: number;
  contractId?: number;
  appointmentId?: number;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const m = useMutation({
    mutationFn: () =>
      api<{ id: number }>("/conversations", {
        method: "POST",
        body: {
          providerId,
          ...(requestId
            ? { requestId }
            : contractId
              ? { contractId }
              : { appointmentId }),
        },
      }),
    onSuccess: (r) => {
      void client.invalidateQueries();
      router.push(`/painel/mensagens?conversa=${r.data.id}`);
    },
  });
  return (
    <span className="action">
      <button
        className="btn secondary"
        disabled={m.isPending}
        onClick={() => m.mutate()}
      >
        {m.isPending ? "Abrindo…" : "Conversar"}
      </button>
      {m.error && <ErrorNotice error={m.error} />}
    </span>
  );
}

export function ContractsList() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const path = `/contracts?page=${page}${status ? `&status=${status}` : ""}`;
  const q = useQuery({
    queryKey: [path],
    queryFn: () => api<Contract[]>(path),
  });
  return (
    <>
      <PageTitle
        title="Contratações"
        description="Acompanhe os serviços contratados e os trabalhos que você assumiu."
      />
      <div className="filters">
        <Field label="Situação">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Todas</option>
            <option value="awarded">Contratado</option>
            <option value="in_progress">Em andamento</option>
            <option value="completed">Concluído</option>
            <option value="cancelled">Cancelado</option>
          </select>
        </Field>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="list">
              {q.data.data.map((c) => (
                <article className="list-row" key={c.id}>
                  <div>
                    <h3>{c.requestTitle}</h3>
                    <p>
                      {c.asCustomer
                        ? "Você está contratando"
                        : "Você está oferecendo o serviço"}{" "}
                      · {money(c.priceCents)}
                    </p>
                  </div>
                  <div className="row-actions">
                    <Badge status={c.status} />
                    <Link
                      className="btn secondary"
                      href={`/painel/contratos/${c.id}`}
                    >
                      Ver contratação
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="Nenhuma contratação encontrada">
              <p>
                Ao aceitar uma proposta, você poderá acompanhar o serviço aqui.
              </p>
            </Empty>
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

export function ContractDetail({ id }: { id: string }) {
  const { user } = useWorkspace();
  const q = useQuery({
    queryKey: [`/contracts/${id}`],
    queryFn: () => api<Contract>(`/contracts/${id}`),
  });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} />;
  const c = q.data.data;
  const providerSide = user.providers.some((p) => p.id === c.providerId);
  return (
    <>
      <PageTitle
        eyebrow={`CONTRATO #${c.id}`}
        title={c.requestTitle}
        description={c.providerName}
        action={<Badge status={c.status} />}
      />
      <div className="panel">
        <h2>O que foi combinado</h2>
        <p className="prose">{c.requestDescription}</p>
        <dl className="detail-summary">
          <div>
            <dt>Valor acordado</dt>
            <dd>{money(c.priceCents)}</dd>
          </div>
          <div>
            <dt>Prazo de execução</dt>
            <dd>{c.executionDays} dias</dd>
          </div>
          <div>
            <dt>Contratado em</dt>
            <dd>{dateTime(c.createdAt)}</dd>
          </div>
        </dl>
        <p className="prose">{c.conditions || "Sem condições adicionais."}</p>
        <div className="row-actions">
          <StartConversation providerId={c.providerId} contractId={c.id} />
          {providerSide && c.status === "awarded" && (
            <Action
              path={`/contracts/${id}/start`}
              confirm="Confirmar o início deste serviço?"
            >
              Iniciar atendimento
            </Action>
          )}
          {providerSide && c.status === "in_progress" && (
            <Action
              path={`/contracts/${id}/complete`}
              confirm="Confirmar que este serviço foi concluído?"
            >
              Concluir serviço
            </Action>
          )}
          {!providerSide && ["awarded", "in_progress"].includes(c.status) && (
            <Link
              href={`/painel/agenda?contrato=${c.id}&profissional=${c.providerSlug}`}
              className="btn"
            >
              Combinar agendamento
            </Link>
          )}
        </div>
      </div>
      {!providerSide && c.status === "completed" && (
        <div className="panel">
          <ReviewForm contractId={c.id} />
        </div>
      )}
      {["awarded", "in_progress"].includes(c.status) && (
        <details className="panel">
          <summary>Cancelar contratação</summary>
          <p className="muted">
            Informe o motivo. A outra parte será notificada.
          </p>
          <ApiForm
            path={`/contracts/${id}/cancel`}
            submit="Confirmar cancelamento"
            build={(f) => ({ reason: str(f, "reason") })}
          >
            <Field label="Motivo do cancelamento">
              <textarea name="reason" minLength={3} maxLength={500} required />
            </Field>
          </ApiForm>
        </details>
      )}
      <History type="contract" id={id} />
      <ReportForm targetType="request" targetId={c.requestId} />
    </>
  );
}

export function ReviewForm({
  contractId,
  appointmentId,
}: {
  contractId?: number;
  appointmentId?: number;
}) {
  const [done, setDone] = useState(false);
  return (
    <>
      <h2>Avalie sua experiência</h2>
      {done ? (
        <p className="notice success">
          Sua avaliação foi publicada. Obrigado por compartilhar sua
          experiência.
        </p>
      ) : (
        <ApiForm
          path="/reviews"
          idempotent
          submit="Publicar avaliação"
          onSuccess={() => setDone(true)}
          build={(f) => ({
            ...(contractId ? { contractId } : { appointmentId }),
            rating: num(f, "rating"),
            comment: str(f, "comment"),
          })}
        >
          <Field label="Nota para o serviço">
            <select name="rating" required defaultValue="">
              <option value="" disabled>
                Selecione uma nota
              </option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "estrela" : "estrelas"}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Como foi o atendimento?">
            <textarea name="comment" maxLength={2000} />
          </Field>
        </ApiForm>
      )}
    </>
  );
}

export function History({ type, id }: { type: string; id: string }) {
  const q = useQuery({
    queryKey: [`/history/${type}/${id}`],
    queryFn: () =>
      api<
        {
          from: string;
          to: string;
          at?: string;
          createdAt?: string;
          note?: string;
        }[]
      >(`/history/${type}/${id}`),
  });
  return (
    <details className="panel">
      <summary>Histórico de atualizações</summary>
      {q.error ? (
        <ErrorNotice error={q.error} />
      ) : (
        q.data?.data.map((h, i) => (
          <p key={i} className="inline-meta">
            <Badge status={h.to} />
            {h.at || h.createdAt ? dateTime((h.at ?? h.createdAt)!) : ""}
            {h.note}
          </p>
        ))
      )}
    </details>
  );
}
