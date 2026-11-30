"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, can, money, dateTime, today } from "@/lib/api";
import type { Provider, Proposal, Service } from "@/lib/types";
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
import {
  Overview,
  ProposalForm,
  RequestsList,
  RequestDetail,
} from "./marketplace";
import { Reviews } from "./discovery";
import { Appointments, ScheduleEditor } from "./scheduling";

export function ProfessionalPage({ section = [] }: { section?: string[] }) {
  const { user, provider, providerLoading, providerError } = useWorkspace();
  const page = section[0];
  if (page === "cadastro") return <ProviderRegistration />;
  if (providerError) return <ErrorNotice error={providerError} />;
  if (providerLoading) return <Loading />;
  if (!provider)
    return user.providers.length ? (
      <Loading />
    ) : (
      <>
        <PageTitle
          title="Seu trabalho merece boas conexões"
          description="Ofereça serviços como profissional autônomo ou empresa usando sua conta atual."
        />
        <div className="welcome">
          <div>
            <h2>Crie seu perfil profissional</h2>
            <p>
              Conte o que você faz, organize sua agenda e receba oportunidades
              compatíveis.
            </p>
          </div>
          <Link href="/painel/profissional/cadastro" className="btn">
            Começar cadastro
          </Link>
        </div>
      </>
    );
  switch (page) {
    case undefined:
      return <Overview professional />;
    case "oportunidades":
      return section[1] ? (
        <RequestDetail id={section[1]} opportunity />
      ) : (
        <RequestsList opportunities />
      );
    case "propostas":
      return <MyProposals />;
    case "servicos":
      return <Services />;
    case "perfil":
      return <ProfileEditor key={provider.id} />;
    case "portfolio":
      return <Portfolio key={provider.id} />;
    case "financeiro":
      return <Finance key={provider.id} />;
    case "avaliacoes":
      return (
        <>
          <PageTitle
            title="Avaliações"
            description="Acompanhe a experiência de quem contratou seus serviços."
          />
          <div className="panel">
            <Reviews
              providerId={provider.id}
              allowReply={can(provider, "team")}
            />
          </div>
        </>
      );
    case "agenda":
      return (
        <>
          <Appointments professional />
          <ScheduleEditor key={provider.id} />
        </>
      );
    case "equipe":
      return <Team key={provider.id} />;
    default:
      return (
        <Empty title="Página não encontrada">
          <Link className="btn" href="/painel/profissional">
            Voltar ao painel
          </Link>
        </Empty>
      );
  }
}

export function ProviderRegistration() {
  const [kind, setKind] = useState("individual");
  const router = useRouter();
  return (
    <>
      <PageTitle
        eyebrow="NOVAS OPORTUNIDADES"
        title="Vamos conhecer seu trabalho"
        description="Você continua podendo contratar serviços com esta mesma conta."
      />
      <div className="panel">
        <ApiForm
          path="/providers"
          idempotent
          submit="Criar perfil profissional"
          onSuccess={() => router.push("/painel/profissional/perfil")}
          build={(f) => ({
            kind,
            slug: str(f, "slug"),
            displayName: str(f, "displayName"),
            headline: str(f, "headline"),
            bio: str(f, "bio"),
            city: str(f, "city"),
            state: str(f, "state").toUpperCase(),
            categoryId: num(f, "categoryId"),
            experienceYears: num(f, "experienceYears"),
            specialties: str(f, "specialties")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            ...(kind === "company"
              ? { legalName: str(f, "legalName"), document: str(f, "document") }
              : {}),
          })}
        >
          <Field label="Como você oferece seus serviços">
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="individual">Profissional autônomo</option>
              <option value="company">Empresa</option>
            </select>
          </Field>
          <Field
            label={
              kind === "company"
                ? "Nome de apresentação da empresa"
                : "Nome profissional"
            }
          >
            <input name="displayName" minLength={2} maxLength={100} required />
          </Field>
          <Field
            label="Seu endereço público"
            hint="Ex.: marina-reformas. Use letras minúsculas, números e hífens."
          >
            <input
              name="slug"
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              minLength={3}
              maxLength={60}
              placeholder="seu-nome-profissional"
              required
            />
          </Field>
          {kind === "company" && (
            <div className="two-col">
              <Field label="Razão social">
                <input
                  name="legalName"
                  minLength={2}
                  maxLength={150}
                  required
                />
              </Field>
              <Field label="CNPJ">
                <input name="document" maxLength={18} required />
              </Field>
            </div>
          )}
          <Field label="Categoria principal">
            <CategorySelect />
          </Field>
          <Field label="Sua especialidade em uma frase">
            <input
              name="headline"
              maxLength={160}
              placeholder="Ex.: Reformas e instalações elétricas residenciais"
            />
          </Field>
          <Field label="Sobre seu trabalho">
            <textarea name="bio" maxLength={2000} />
          </Field>
          <div className="two-col">
            <Field label="Cidade">
              <input name="city" minLength={2} maxLength={100} required />
            </Field>
            <Field label="Estado (UF)">
              <input
                name="state"
                minLength={2}
                maxLength={2}
                pattern="[A-Za-z]{2}"
                required
              />
            </Field>
          </div>
          <div className="two-col">
            <Field label="Anos de experiência">
              <input
                name="experienceYears"
                type="number"
                min="0"
                max="80"
                defaultValue="0"
                required
              />
            </Field>
            <Field
              label="Especialidades"
              hint="Separe por vírgulas. Até 15 especialidades, com 2 a 40 caracteres cada."
            >
              <input
                name="specialties"
                maxLength={600}
                placeholder="Instalações, Manutenção"
              />
            </Field>
          </div>
        </ApiForm>
      </div>
    </>
  );
}

function MyProposals() {
  const { provider, providerId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<number>();
  const path = `/proposals?providerId=${providerId}&page=${page}`;
  const q = useQuery({
    queryKey: [path],
    queryFn: () => api<Proposal[]>(path),
    enabled: can(provider, "proposals"),
  });
  if (!can(provider, "proposals"))
    return <Empty title="Seu acesso não permite gerenciar propostas" />;
  return (
    <>
      <PageTitle
        title="Minhas propostas"
        description="Acompanhe as condições que você enviou e as respostas dos clientes."
      />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : (
        <>
          {q.data.data.length ? (
            q.data.data.map((p) => (
              <article key={p.id} className="panel">
                <div className="section-head" style={{ marginTop: 0 }}>
                  <h2>{p.requestTitle}</h2>
                  <Badge status={p.status} />
                </div>
                <p>
                  <strong>{money(p.priceCents)}</strong> · Execução em{" "}
                  {p.executionDays} dias · Válida até {dateTime(p.validUntil)}
                </p>
                <p className="prose">{p.conditions}</p>
                {p.status === "sent" && (
                  <>
                    <div className="row-actions">
                      <button
                        className="btn secondary"
                        onClick={() =>
                          setEdit(edit === p.id ? undefined : p.id)
                        }
                      >
                        {edit === p.id ? "Fechar edição" : "Editar proposta"}
                      </button>
                      <Action
                        path={`/proposals/${p.id}/withdraw`}
                        confirm="Retirar esta proposta?"
                      >
                        Retirar proposta
                      </Action>
                    </div>
                    {edit === p.id && (
                      <ProposalForm
                        requestId={String(p.requestId)}
                        providerId={providerId!}
                        proposal={p}
                        onSuccess={() => setEdit(undefined)}
                      />
                    )}
                  </>
                )}
                {p.status === "accepted" && (
                  <Link className="text-link" href="/painel/contratos">
                    Acompanhar contratação
                  </Link>
                )}
              </article>
            ))
          ) : (
            <Empty title="Você ainda não enviou propostas">
              <Link className="btn" href="/painel/profissional/oportunidades">
                Explorar oportunidades
              </Link>
            </Empty>
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

function ServiceForm({
  service,
  providerId,
  onSuccess,
}: {
  service?: Service;
  providerId: number;
  onSuccess: () => void;
}) {
  return (
    <ApiForm
      path={`/providers/${providerId}/services${service ? `/${service.id}` : ""}`}
      method={service ? "PUT" : "POST"}
      submit={service ? "Salvar serviço" : "Cadastrar serviço"}
      onSuccess={onSuccess}
      build={(f) => ({
        name: str(f, "name"),
        description: str(f, "description"),
        categoryId: num(f, "categoryId"),
        durationMinutes: num(f, "durationMinutes"),
        priceType: "quote",
        modalities: f.getAll("modalities"),
        active: f.get("active") === "on",
        color: service?.color ?? "sage",
        imageFileIds:
          service?.images.map((url) => url.split("/").at(-1)).filter(Boolean) ??
          [],
      })}
    >
      <Field label="Nome do serviço">
        <input
          name="name"
          minLength={2}
          maxLength={100}
          defaultValue={service?.name ?? ""}
          required
        />
      </Field>
      <Field label="Categoria ou especialidade">
        <CategorySelect defaultValue={service?.categoryId ?? ""} />
      </Field>
      <Field label="Descrição">
        <textarea
          name="description"
          maxLength={1000}
          defaultValue={service?.description ?? ""}
        />
      </Field>
      <Field
        label="Duração de referência (minutos)"
        hint="Usada para organizar os horários. Múltiplos de 15 minutos."
      >
        <input
          name="durationMinutes"
          type="number"
          min="15"
          max="1440"
          step="15"
          defaultValue={service?.durationMinutes ?? 60}
          required
        />
      </Field>
      <p className="field">Modalidades de atendimento</p>
      {[
        ["home", "Em domicílio"],
        ["presential", "No meu local de atendimento"],
        ["remote", "On-line"],
      ].map(([value, text]) => (
        <label key={value} className="check">
          <input
            type="checkbox"
            name="modalities"
            value={value}
            defaultChecked={
              service ? service.modalities.includes(value) : value === "home"
            }
          />
          {text}
        </label>
      ))}
      <label className="check">
        <input
          type="checkbox"
          name="active"
          defaultChecked={service?.active ?? true}
        />
        Serviço disponível no meu perfil
      </label>
      <p className="notice">
        Este serviço será oferecido sob orçamento. Você define o valor ao enviar
        uma proposta para cada solicitação.
      </p>
    </ApiForm>
  );
}

function Services() {
  const { provider, providerId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Service | "new">();
  const q = useQuery({
    queryKey: ["services", providerId, page],
    queryFn: () =>
      api<Service[]>(`/providers/${providerId}/services?page=${page}`),
    enabled: !!providerId,
  });
  return (
    <>
      <PageTitle
        title="Meus serviços"
        description="Mostre o que você faz. Cada trabalho começa com uma solicitação e um orçamento."
        action={
          can(provider, "services") && (
            <button className="btn" onClick={() => setEditing("new")}>
              Adicionar serviço
            </button>
          )
        }
      />
      {editing && (
        <section className="panel">
          <div className="section-head" style={{ marginTop: 0 }}>
            <h2>{editing === "new" ? "Novo serviço" : "Editar serviço"}</h2>
            <button className="text-link" onClick={() => setEditing(undefined)}>
              Fechar
            </button>
          </div>
          <ServiceForm
            key={editing === "new" ? "new" : editing.id}
            providerId={providerId!}
            service={editing === "new" ? undefined : editing}
            onSuccess={() => setEditing(undefined)}
          />
        </section>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="list">
              {q.data.data.map((s) => (
                <article className="list-row" key={s.id}>
                  <div>
                    <h3>{s.name}</h3>
                    <p>{s.description}</p>
                    <p>
                      Sob orçamento · {s.durationMinutes} min. de referência
                    </p>
                  </div>
                  <div className="row-actions">
                    <Badge status={s.active ? "active" : "hidden"} />
                    {can(provider, "services") && (
                      <button
                        className="btn secondary"
                        onClick={() => setEditing(s)}
                      >
                        Editar
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="Seu primeiro serviço abre novas oportunidades">
              <p>
                Cadastre sua especialidade para aparecer nas buscas e receber
                solicitações compatíveis.
              </p>
            </Empty>
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

function ProfileEditor() {
  const { provider: p, providerId } = useWorkspace();
  const areas = useQuery({
    queryKey: ["areas", providerId],
    queryFn: () =>
      api<{ id: number; city: string; state: string; region: string }[]>(
        `/providers/${providerId}/areas`,
      ),
  });
  const manager = can(p, "__manager_only__");
  return (
    <>
      <PageTitle
        title="Perfil e configurações"
        description="Cuide da sua apresentação e das regiões em que você atende."
        action={
          <Link href={`/profissionais/${p!.slug}`} className="btn secondary">
            Ver perfil público
          </Link>
        }
      />
      <div className="two-panel">
        <section className="panel">
          <h2>Apresentação profissional</h2>
          {manager ? (
            <ApiForm
              key={p!.id}
              path={`/providers/${providerId}/profile`}
              method="PATCH"
              build={async (f) => {
                const body: Record<string, unknown> = {
                  displayName: str(f, "displayName"),
                  headline: str(f, "headline"),
                  bio: str(f, "bio"),
                  city: str(f, "city"),
                  state: str(f, "state").toUpperCase(),
                  availability: str(f, "availability"),
                  specialties: str(f, "specialties")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                  showPhone: f.get("showPhone") === "on",
                  autoApprove: f.get("autoApprove") === "on",
                };
                if (str(f, "publicPhone"))
                  body.publicPhone = str(f, "publicPhone").replace(/\D/g, "");
                if (str(f, "categoryId"))
                  body.categoryId = num(f, "categoryId");
                for (const [field, purpose] of [
                  ["avatarFileId", "avatar"],
                  ["coverFileId", "cover"],
                ]) {
                  const file = f.get(field);
                  if (file instanceof File && file.size)
                    body[field] = await upload(file, purpose);
                }
                return body;
              }}
            >
              <Field label="Nome de apresentação">
                <input
                  name="displayName"
                  defaultValue={p!.displayName}
                  minLength={2}
                  maxLength={100}
                  required
                />
              </Field>
              <Field label="Especialidade em uma frase">
                <input
                  name="headline"
                  maxLength={160}
                  defaultValue={p!.headline}
                />
              </Field>
              <Field label="Sobre seu trabalho">
                <textarea name="bio" maxLength={2000} defaultValue={p!.bio} />
              </Field>
              <Field label="Categoria principal">
                <CategorySelect
                  defaultValue={p!.categoryId ?? ""}
                  required={false}
                />
              </Field>
              <Field label="Especialidades separadas por vírgulas">
                <input
                  name="specialties"
                  defaultValue={p!.specialties.join(", ")}
                  maxLength={600}
                />
              </Field>
              <div className="two-col">
                <Field label="Cidade">
                  <input
                    name="city"
                    defaultValue={p!.city}
                    maxLength={100}
                    required
                  />
                </Field>
                <Field label="UF">
                  <input
                    name="state"
                    defaultValue={p!.state}
                    maxLength={2}
                    minLength={2}
                    required
                  />
                </Field>
              </div>
              <Field label="Disponibilidade">
                <select name="availability" defaultValue={p!.availability}>
                  <option value="available">
                    Disponível para novos serviços
                  </option>
                  <option value="busy">Ocupado</option>
                  <option value="unavailable">Indisponível</option>
                </select>
              </Field>
              <Field label="Telefone público">
                <input
                  name="publicPhone"
                  type="tel"
                  defaultValue={p!.publicPhone ?? ""}
                />
              </Field>
              <label className="check">
                <input
                  type="checkbox"
                  name="showPhone"
                  defaultChecked={p!.showPhone}
                />
                Exibir telefone no perfil público
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  name="autoApprove"
                  defaultChecked={p!.autoApprove}
                />
                Confirmar automaticamente os agendamentos
              </label>
              <Field label="Foto de perfil">
                <input
                  type="file"
                  name="avatarFileId"
                  accept="image/png,image/jpeg,image/webp"
                />
              </Field>
              <Field label="Imagem de capa">
                <input
                  type="file"
                  name="coverFileId"
                  accept="image/png,image/jpeg,image/webp"
                />
              </Field>
            </ApiForm>
          ) : (
            <p>Somente proprietário ou gerente pode editar este perfil.</p>
          )}
        </section>
        <div>
          <section className="panel">
            <h2>Regiões de atendimento</h2>
            {areas.error ? (
              <ErrorNotice error={areas.error} />
            ) : (
              areas.data?.data.map((a) => (
                <div className="list-row" key={a.id}>
                  <p>
                    {a.city}, {a.state}
                    {a.region ? ` · ${a.region}` : ""}
                  </p>
                  {can(p, "services") && (
                    <Action
                      path={`/providers/${providerId}/areas/${a.id}`}
                      method="DELETE"
                      confirm="Remover esta região de atendimento?"
                    >
                      Remover
                    </Action>
                  )}
                </div>
              ))
            )}
            {can(p, "services") && (
              <ApiForm
                path={`/providers/${providerId}/areas`}
                submit="Adicionar região"
                build={(f) => ({
                  city: str(f, "city"),
                  state: str(f, "state").toUpperCase(),
                  region: str(f, "region"),
                })}
              >
                <Field label="Cidade">
                  <input name="city" minLength={2} maxLength={100} required />
                </Field>
                <Field label="UF">
                  <input name="state" minLength={2} maxLength={2} required />
                </Field>
                <Field label="Bairro ou região (opcional)">
                  <input name="region" maxLength={100} />
                </Field>
              </ApiForm>
            )}
          </section>
          {p!.kind === "company" && (
            <section className="panel">
              <h2>Equipe da empresa</h2>
              <p className="muted">Organize os membros e seus acessos.</p>
              <Link
                className="btn secondary"
                href="/painel/profissional/equipe"
              >
                Gerenciar equipe
              </Link>
            </section>
          )}
          <section className="panel">
            <h2>Verificação profissional</h2>
            <p className="muted">
              Envie um documento para análise. O selo é concedido após aprovação
              administrativa.
            </p>
            {p!.memberRole === "owner" && (
              <ApiForm
                path={`/providers/${providerId}/verification`}
                submit="Enviar para análise"
                build={async (f) => ({
                  documentType: str(f, "documentType"),
                  fileId: await upload(
                    f.get("file") as File,
                    "verification_document",
                  ),
                })}
              >
                <Field label="Tipo de documento">
                  <select name="documentType">
                    <option value="identity">Identidade</option>
                    <option value="cnh">CNH</option>
                    <option value="cnpj">CNPJ</option>
                    <option value="address_proof">
                      Comprovante de endereço
                    </option>
                    <option value="certificate">Certificado</option>
                  </select>
                </Field>
                <Field label="Arquivo privado (até 5 MB)">
                  <input
                    type="file"
                    name="file"
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    required
                  />
                </Field>
              </ApiForm>
            )}
          </section>
          <Link className="text-link" href="/painel/profissional/cadastro">
            Cadastrar outro perfil empresarial
          </Link>
        </div>
      </div>
    </>
  );
}

function Portfolio() {
  const { provider: p, providerId } = useWorkspace();
  const q = useQuery({
    queryKey: ["public-provider", p!.slug],
    queryFn: () => api<Provider>(`/providers/${p!.slug}`),
  });
  return (
    <>
      <PageTitle
        title="Portfólio"
        description="Mostre trabalhos que representam sua experiência."
      />
      {can(p, "services") && (
        <section className="panel">
          <h2>Adicionar trabalho</h2>
          <ApiForm
            path={`/providers/${providerId}/portfolio`}
            submit="Adicionar ao portfólio"
            build={async (f) => ({
              title: str(f, "title"),
              description: str(f, "description"),
              fileId: await upload(f.get("file") as File, "portfolio"),
            })}
          >
            <Field label="Título do trabalho">
              <input name="title" minLength={2} maxLength={100} required />
            </Field>
            <Field label="Descrição">
              <textarea name="description" maxLength={1000} />
            </Field>
            <Field label="Imagem (até 5 MB)">
              <input
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                required
              />
            </Field>
          </ApiForm>
        </section>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} />
      ) : q.data.data.portfolio?.length ? (
        <div className="portfolio-grid">
          {q.data.data.portfolio.map((i) => (
            <article className="panel" key={i.id}>
              <Image
                src={i.url}
                alt={i.title}
                width={500}
                height={320}
                unoptimized
              />
              <h2>{i.title}</h2>
              <p>{i.description}</p>
              {can(p, "services") && (
                <Action
                  path={`/providers/${providerId}/portfolio/${i.id}`}
                  method="DELETE"
                  confirm="Remover este trabalho do portfólio?"
                >
                  Remover
                </Action>
              )}
            </article>
          ))}
        </div>
      ) : (
        <Empty title="Seu portfólio começa com um trabalho" />
      )}
    </>
  );
}

type FinanceSummary = {
  revenueCents: number;
  receivedCents: number;
  pendingCents: number;
  servicesDone: number;
  averageTicketCents: number;
};
function Finance() {
  const { provider, providerId } = useWorkspace();
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const period = `from=${from}&to=${to}`;
  const base = `/providers/${providerId}/finance`;
  const summary = useQuery({
    queryKey: [base, "summary", period],
    queryFn: () => api<FinanceSummary>(`${base}/summary?${period}`),
    enabled: can(provider, "finance"),
  });
  const entries = useQuery({
    queryKey: [base, "entries", period, page],
    queryFn: () =>
      api<
        {
          id: number;
          description: string;
          amountCents: number;
          status: string;
          occurredAt: string;
        }[]
      >(`${base}/entries?${period}&page=${page}`),
    enabled: can(provider, "finance"),
  });
  if (!can(provider, "finance"))
    return <Empty title="Seu acesso não permite consultar o financeiro" />;
  return (
    <>
      <PageTitle
        title="Financeiro"
        description="Organize os valores dos seus serviços e os recebimentos declarados."
        action={
          <a
            className="btn secondary"
            href={`/api/v1${base}/export.csv?${period}`}
            download
          >
            Exportar CSV
          </a>
        }
      />
      <div className="filters">
        <Field label="De">
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        <Field label="Até">
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </Field>
      </div>
      {summary.error ? (
        <ErrorNotice error={summary.error} />
      ) : (
        <div className="metric-grid">
          {[
            ["Registrado no período", summary.data?.data.revenueCents],
            ["Recebido declarado", summary.data?.data.receivedCents],
            ["Pendente no período", summary.data?.data.pendingCents],
          ].map(([label, value]) => (
            <div className="metric" key={String(label)}>
              <p>{label}</p>
              <strong>{typeof value === "number" ? money(value) : "—"}</strong>
            </div>
          ))}
        </div>
      )}
      <p className="notice">
        Os recebimentos são declarações do prestador. O AgendaFácil não processa
        pagamentos nem confirma transações bancárias.
      </p>
      {entries.isPending ? (
        <Loading />
      ) : entries.error ? (
        <ErrorNotice error={entries.error} />
      ) : (
        <>
          {entries.data.data.length ? (
            <div className="list">
              {entries.data.data.map((e) => (
                <div className="list-row" key={e.id}>
                  <div>
                    <h3>{e.description}</h3>
                    <p>
                      {money(e.amountCents)} · {dateTime(e.occurredAt)}
                    </p>
                  </div>
                  <div className="row-actions">
                    <Badge status={e.status} />
                    {e.status === "pending" && (
                      <Action
                        path={`${base}/entries/${e.id}/receive`}
                        confirm="Confirmar que você recebeu este valor? Essa informação é uma declaração sua."
                      >
                        Declarar recebido
                      </Action>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Nenhum lançamento neste período" />
          )}
          <Pagination meta={entries.data.meta} page={page} onChange={setPage} />
        </>
      )}
      <details className="panel">
        <summary>Adicionar lançamento manual</summary>
        <ApiForm
          path={`${base}/entries`}
          idempotent
          submit="Registrar lançamento"
          build={(f) => ({
            description: str(f, "description"),
            amountCents: Math.round(num(f, "amount") * 100),
          })}
        >
          <Field label="Descrição">
            <input name="description" minLength={2} maxLength={200} required />
          </Field>
          <Field label="Valor (R$)">
            <input
              type="number"
              name="amount"
              min="0"
              max="1000000"
              step="0.01"
              required
            />
          </Field>
        </ApiForm>
      </details>
    </>
  );
}

function Team() {
  const { provider, providerId } = useWorkspace();
  const q = useQuery({
    queryKey: ["team", providerId],
    queryFn: () =>
      api<
        {
          userId: number;
          name: string;
          email: string;
          role: string;
          permissions: string[];
        }[]
      >(`/providers/${providerId}/members`),
    enabled: can(provider, "team"),
  });
  if (provider!.kind !== "company" || !can(provider, "team"))
    return <Empty title="Sem acesso à gestão de equipe neste perfil" />;
  return (
    <>
      <PageTitle
        title="Equipe"
        description="Adicione pessoas que já têm uma conta no AgendaFácil."
      />
      {q.error && <ErrorNotice error={q.error} />}
      {q.data?.data.map((m) => (
        <div className="panel" key={m.userId}>
          <h2>{m.name}</h2>
          <p>
            {m.email} ·{" "}
            {m.role === "owner"
              ? "Proprietário"
              : m.role === "manager"
                ? "Gerente"
                : "Membro"}
          </p>
          <p className="muted">{m.permissions.join(", ")}</p>
          {m.role !== "owner" && (
            <Action
              path={`/providers/${providerId}/members/${m.userId}`}
              method="DELETE"
              confirm="Remover esta pessoa da equipe e desativar sua agenda?"
            >
              Remover da equipe
            </Action>
          )}
        </div>
      ))}
      <section className="panel">
        <h2>Adicionar membro</h2>
        <ApiForm
          path={`/providers/${providerId}/members`}
          submit="Adicionar à equipe"
          build={(f) => ({
            email: str(f, "email"),
            role: str(f, "role"),
            permissions: f.getAll("permissions"),
            title: str(f, "title"),
          })}
        >
          <Field label="E-mail da pessoa">
            <input name="email" type="email" required />
          </Field>
          <Field label="Função">
            <input name="title" maxLength={80} />
          </Field>
          <Field label="Acesso">
            <select name="role">
              <option value="staff">Membro com permissões específicas</option>
              {provider!.memberRole === "owner" && (
                <option value="manager">Gerente</option>
              )}
            </select>
          </Field>
          {[
            ["services", "Serviços e portfólio"],
            ["agenda", "Jornada e bloqueios"],
            ["requests", "Oportunidades"],
            ["proposals", "Propostas e contratos"],
            ["appointments", "Atendimentos"],
            ["finance", "Financeiro"],
            ["team", "Equipe"],
          ]
            .filter(([permission]) => can(provider, permission))
            .map(([value, label]) => (
              <label className="check" key={value}>
                <input type="checkbox" name="permissions" value={value} />
                {label}
              </label>
            ))}
        </ApiForm>
      </section>
    </>
  );
}
