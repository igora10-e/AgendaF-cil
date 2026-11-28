"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, dateTime } from "@/lib/api";
import {
  Action,
  ApiForm,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Pagination,
  num,
  str,
} from "./ui";

const modules = {
  usuarios: {
    label: "Usuários",
    path: "users",
    columns: [
      ["name", "Nome"],
      ["email", "E-mail"],
      ["roles", "Papéis"],
      ["status", "Situação"],
    ],
  },
  profissionais: {
    label: "Profissionais",
    path: "providers",
    query: "kind=individual",
    columns: [
      ["displayName", "Nome"],
      ["city", "Cidade"],
      ["status", "Situação"],
    ],
  },
  empresas: {
    label: "Empresas",
    path: "providers",
    query: "kind=company",
    columns: [
      ["displayName", "Nome"],
      ["city", "Cidade"],
      ["status", "Situação"],
    ],
  },
  categorias: {
    label: "Categorias",
    path: "categories",
    columns: [
      ["name", "Nome"],
      ["slug", "Endereço"],
      ["parentId", "Categoria principal"],
      ["active", "Ativa"],
    ],
  },
  denuncias: {
    label: "Denúncias",
    path: "reports",
    columns: [
      ["targetType", "Tipo"],
      ["targetId", "Referência"],
      ["reason", "Motivo"],
      ["status", "Situação"],
    ],
  },
  verificacoes: {
    label: "Verificações",
    path: "verifications",
    query: "status=pending",
    columns: [
      ["providerName", "Profissional"],
      ["documentType", "Documento"],
      ["status", "Situação"],
    ],
  },
  avaliacoes: {
    label: "Avaliações",
    path: "reviews",
    columns: [
      ["providerId", "Prestador"],
      ["rating", "Nota"],
      ["comment", "Comentário"],
      ["status", "Situação"],
    ],
  },
  auditoria: {
    label: "Auditoria",
    path: "audit",
    columns: [
      ["createdAt", "Data"],
      ["actorUserId", "Autor"],
      ["action", "Ação"],
      ["entityId", "Referência"],
      ["requestId", "Rastreio"],
    ],
  },
} satisfies Record<
  string,
  { label: string; path: string; query?: string; columns: string[][] }
>;
type ModuleKey = keyof typeof modules;
type Row = Record<string, unknown> & { id: number; status?: string };

function display(value: unknown, key: string) {
  if (value == null) return "—";
  if (key === "status") return <Badge status={String(value)} />;
  if (key.endsWith("At") && typeof value === "string") return dateTime(value);
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function AdminPage({ section }: { section?: string }) {
  const moduleKey =
    section && Object.hasOwn(modules, section)
      ? (section as ModuleKey)
      : undefined;
  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRAÇÃO"
        title={moduleKey ? modules[moduleKey].label : "Visão da plataforma"}
        description="Gestão e moderação com acesso restrito e ações auditadas."
      />
      <nav className="tabs" aria-label="Administração">
        <Link className={!section ? "active" : ""} href="/painel/admin">
          Indicadores
        </Link>
        {Object.entries(modules).map(([key, module]) => (
          <Link
            key={key}
            className={section === key ? "active" : ""}
            href={`/painel/admin/${key}`}
          >
            {module.label}
          </Link>
        ))}
      </nav>
      {moduleKey ? (
        <AdminList key={moduleKey} moduleKey={moduleKey} />
      ) : section ? (
        <Empty title="Página não encontrada" />
      ) : (
        <AdminMetrics />
      )}
    </>
  );
}

function AdminMetrics() {
  const q = useQuery({
    queryKey: ["admin-metrics"],
    queryFn: () =>
      api<{
        totals: Record<string, number>;
        topCategories: { id: number; name: string; requests: number }[];
      }>("/admin/metrics"),
  });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} retry={() => q.refetch()} />;
  const titles: Record<string, string> = {
    users: "Usuários",
    professionals: "Profissionais",
    companies: "Empresas",
    requests: "Solicitações",
    appointments: "Agendamentos",
    completedServices: "Serviços concluídos",
  };
  return (
    <>
      <div className="metric-grid">
        {Object.entries(q.data.data.totals).map(([key, value]) => (
          <div className="metric" key={key}>
            <p>{titles[key] ?? key}</p>
            <strong>{value.toLocaleString("pt-BR")}</strong>
          </div>
        ))}
      </div>
      <section className="panel">
        <h2>Categorias com mais solicitações</h2>
        {q.data.data.topCategories.length ? (
          q.data.data.topCategories.map((c) => (
            <p className="list-row" key={c.id}>
              <span>{c.name}</span>
              <strong>{c.requests}</strong>
            </p>
          ))
        ) : (
          <Empty title="Ainda não há solicitações" />
        )}
      </section>
    </>
  );
}

function AdminList({ moduleKey }: { moduleKey: ModuleKey }) {
  const config: {
    label: string;
    path: string;
    query?: string;
    columns: string[][];
  } = modules[moduleKey];
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<Row>();
  const [create, setCreate] = useState(false);
  const path = `/admin/${config.path}?page=${page}${config.query ? `&${config.query}` : ""}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const q = useQuery({ queryKey: [path], queryFn: () => api<Row[]>(path) });
  return (
    <>
      {["usuarios", "profissionais", "empresas"].includes(moduleKey) && (
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(str(new FormData(e.currentTarget), "q"));
            setPage(1);
          }}
        >
          <Field label="Pesquisar">
            <input
              name="q"
              maxLength={100}
              placeholder="Nome ou identificação"
            />
          </Field>
          <button className="btn">Buscar</button>
        </form>
      )}
      {moduleKey === "categorias" && (
        <p>
          <button
            className="btn"
            onClick={() => {
              setCreate(!create);
              setFocused(undefined);
            }}
          >
            Nova categoria
          </button>
        </p>
      )}
      {create && moduleKey === "categorias" && (
        <section className="panel">
          <CategoryForm
            onSuccess={() => setCreate(false)}
            categories={q.data?.data ?? []}
          />
        </section>
      )}
      {focused && (
        <section className="panel">
          <div className="section-head" style={{ marginTop: 0 }}>
            <h2>Gerenciar #{focused.id}</h2>
            <button className="text-link" onClick={() => setFocused(undefined)}>
              Fechar
            </button>
          </div>
          <AdminActions
            key={focused.id}
            moduleKey={moduleKey}
            row={focused}
            categories={q.data?.data ?? []}
            onSuccess={() => setFocused(undefined)}
          />
        </section>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {q.data.data.length ? (
            <div className="list table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    {config.columns.map(([key, title]) => (
                      <th key={key}>{title}</th>
                    ))}
                    {moduleKey !== "auditoria" && <th>Gestão</th>}
                  </tr>
                </thead>
                <tbody>
                  {q.data.data.map((row) => (
                    <tr key={row.id}>
                      <td>{row.id}</td>
                      {config.columns.map(([key]) => (
                        <td key={key}>{display(row[key], key)}</td>
                      ))}
                      {moduleKey !== "auditoria" && (
                        <td>
                          <button
                            className="text-link"
                            onClick={() => {
                              setFocused(row);
                              setCreate(false);
                            }}
                          >
                            Gerenciar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nenhum registro encontrado" />
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

function CategoryForm({
  row,
  categories,
  onSuccess,
}: {
  row?: Row;
  categories: Row[];
  onSuccess: () => void;
}) {
  return (
    <ApiForm
      path={`/admin/categories${row ? `/${row.id}` : ""}`}
      method={row ? "PATCH" : "POST"}
      submit="Salvar categoria"
      onSuccess={onSuccess}
      build={(f) => ({
        name: str(f, "name"),
        slug: str(f, "slug"),
        description: str(f, "description"),
        parentId: str(f, "parentId") ? num(f, "parentId") : null,
        active: f.get("active") === "on",
        sortOrder: num(f, "sortOrder"),
      })}
    >
      <Field label="Nome">
        <input
          name="name"
          minLength={2}
          maxLength={80}
          defaultValue={String(row?.name ?? "")}
          required
        />
      </Field>
      <Field label="Endereço (slug)">
        <input
          name="slug"
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          minLength={3}
          maxLength={60}
          defaultValue={String(row?.slug ?? "")}
          required
        />
      </Field>
      <Field label="Categoria principal">
        <select name="parentId" defaultValue={String(row?.parentId ?? "")}>
          <option value="">É uma categoria principal</option>
          {categories
            .filter((c) => !c.parentId && c.id !== row?.id)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {String(c.name)}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Descrição">
        <textarea
          name="description"
          maxLength={500}
          defaultValue={String(row?.description ?? "")}
        />
      </Field>
      <Field label="Ordem de exibição">
        <input
          name="sortOrder"
          type="number"
          min="0"
          max="10000"
          defaultValue={Number(row?.sortOrder ?? 0)}
          required
        />
      </Field>
      <label className="check">
        <input
          name="active"
          type="checkbox"
          defaultChecked={row ? !!row.active : true}
        />
        Categoria ativa
      </label>
    </ApiForm>
  );
}

function AdminActions({
  moduleKey,
  row: r,
  categories,
  onSuccess,
}: {
  moduleKey: ModuleKey;
  row: Row;
  categories: Row[];
  onSuccess: () => void;
}) {
  if (moduleKey === "categorias")
    return (
      <CategoryForm row={r} categories={categories} onSuccess={onSuccess} />
    );
  if (moduleKey === "usuarios")
    return (
      <>
        <p>
          {String(r.name)} · {String(r.email)}
        </p>
        {r.status === "suspended" ? (
          <Action
            path={`/admin/users/${r.id}/reactivate`}
            confirm="Reativar esta conta?"
            onSuccess={onSuccess}
          >
            Reativar conta
          </Action>
        ) : (
          <ApiForm
            path={`/admin/users/${r.id}/suspend`}
            submit="Suspender conta"
            onSuccess={onSuccess}
            build={(f) => ({ reason: str(f, "reason") })}
          >
            <Field label="Motivo da suspensão">
              <textarea name="reason" minLength={3} maxLength={500} required />
            </Field>
          </ApiForm>
        )}
        <details style={{ marginTop: 20 }}>
          <summary>Acesso administrativo</summary>
          <p className="muted">
            A alteração de papéis é auditada. Revise a identidade do usuário
            antes de conceder acesso.
          </p>
          {Array.isArray(r.roles) && r.roles.includes("admin") ? (
            <Action
              path={`/admin/users/${r.id}/roles/admin`}
              method="DELETE"
              confirm="Revogar o acesso administrativo deste usuário?"
              onSuccess={onSuccess}
            >
              Revogar administrador
            </Action>
          ) : (
            <Action
              path={`/admin/users/${r.id}/roles/admin`}
              method="PUT"
              confirm={`Conceder acesso administrativo a ${r.email}?`}
              onSuccess={onSuccess}
            >
              Conceder administrador
            </Action>
          )}
        </details>
      </>
    );
  if (moduleKey === "profissionais" || moduleKey === "empresas")
    return (
      <ApiForm
        path={`/admin/providers/${r.id}/status`}
        method="PATCH"
        onSuccess={onSuccess}
        build={(f) => ({ status: str(f, "status"), reason: str(f, "reason") })}
      >
        <Field label="Situação do prestador">
          <select name="status" defaultValue={r.status}>
            <option value="active">Ativo</option>
            <option value="hidden">Oculto</option>
            <option value="suspended">Suspenso</option>
          </select>
        </Field>
        <Field label="Motivo">
          <textarea name="reason" minLength={3} maxLength={500} required />
        </Field>
      </ApiForm>
    );
  if (moduleKey === "avaliacoes")
    return (
      <>
        <p className="prose">{String(r.comment)}</p>
        <ApiForm
          path={`/admin/reviews/${r.id}/moderate`}
          onSuccess={onSuccess}
          build={(f) => ({
            action: str(f, "action"),
            reason: str(f, "reason"),
          })}
        >
          <Field label="Ação de moderação">
            <select name="action">
              <option value="hide">Ocultar</option>
              <option value="restore">Restaurar</option>
              <option value="remove">Remover</option>
            </select>
          </Field>
          <Field label="Motivo">
            <textarea name="reason" minLength={3} maxLength={500} required />
          </Field>
        </ApiForm>
      </>
    );
  if (moduleKey === "verificacoes")
    return (
      <>
        <a
          href={`/api/v1/files/${encodeURIComponent(String(r.documentFileId))}`}
          className="text-link"
          target="_blank"
          rel="noreferrer"
        >
          Abrir documento privado
        </a>
        <ApiForm
          path={`/admin/verifications/${r.id}/decision`}
          onSuccess={onSuccess}
          build={(f) => ({
            decision: str(f, "decision"),
            reason: str(f, "reason"),
          })}
        >
          <Field label="Decisão">
            <select name="decision">
              <option value="approve">Aprovar verificação</option>
              <option value="reject">Rejeitar</option>
            </select>
          </Field>
          <Field label="Justificativa">
            <textarea name="reason" minLength={3} maxLength={500} required />
          </Field>
        </ApiForm>
      </>
    );
  if (moduleKey === "denuncias")
    return (
      <>
        <p className="prose">{String(r.details ?? "")}</p>
        {r.status === "open" && (
          <Action path={`/admin/reports/${r.id}/claim`} onSuccess={onSuccess}>
            Assumir análise
          </Action>
        )}
        {["open", "reviewing"].includes(r.status ?? "") && (
          <ApiForm
            path={`/admin/reports/${r.id}/resolve`}
            submit="Concluir análise"
            onSuccess={onSuccess}
            build={(f) => ({
              outcome: str(f, "outcome"),
              resolution: str(f, "resolution"),
              targetAction: str(f, "targetAction"),
            })}
          >
            <Field label="Resultado">
              <select name="outcome">
                <option value="resolved">Resolvida</option>
                <option value="dismissed">Arquivada</option>
              </select>
            </Field>
            <Field label="Ação sobre o alvo">
              <select name="targetAction">
                <option value="none">Nenhuma</option>
                {r.targetType === "review" && (
                  <>
                    <option value="hide_review">Ocultar avaliação</option>
                    <option value="remove_review">Remover avaliação</option>
                  </>
                )}
                {r.targetType === "provider" && (
                  <option value="suspend_provider">Suspender prestador</option>
                )}
                {r.targetType === "user" && (
                  <option value="suspend_user">Suspender usuário</option>
                )}
              </select>
            </Field>
            <Field label="Conclusão">
              <textarea name="resolution" maxLength={1000} required />
            </Field>
          </ApiForm>
        )}
      </>
    );
  return null;
}
