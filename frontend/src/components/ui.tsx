"use client";

import Link from "next/link";
import { CalendarCheck, LoaderCircle, Inbox, AlertCircle } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { Category, PageMeta } from "@/lib/types";

export function Logo() {
  return (
    <Link href="/" className="brand">
      <CalendarCheck size={27} />
      AgendaFácil
    </Link>
  );
}
export function PublicHeader() {
  return (
    <header className="public-header">
      <Logo />
      <nav>
        <Link href="/buscar">Encontrar profissionais</Link>
        <Link href="/painel">Minha conta</Link>
      </nav>
    </header>
  );
}
export function Loading() {
  return (
    <div className="empty" role="status">
      <LoaderCircle className="spin" size={26} />
      <p>Carregando…</p>
    </div>
  );
}
export function ErrorNotice({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="notice error" role="alert">
      <AlertCircle size={20} />
      <div>
        <p>
          {error instanceof Error
            ? error.message
            : "Ocorreu um erro. Tente novamente."}
        </p>
        {error instanceof ApiError &&
          error.details?.map((d) => <p key={d.field}>{d.message}</p>)}
        {error instanceof ApiError && error.requestId && (
          <small>Referência: {error.requestId}</small>
        )}
        {error instanceof ApiError && error.status === 401 && (
          <p>
            <Link className="text-link" href="/entrar">
              Entre novamente para continuar
            </Link>
          </p>
        )}
        {retry && (
          <button type="button" className="text-link" onClick={retry}>
            Tentar novamente
          </button>
        )}
      </div>
    </div>
  );
}
export function Empty({
  title = "Nada por aqui ainda",
  children,
}: {
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <Inbox size={34} strokeWidth={1.4} />
      <h2>{title}</h2>
      {children && <div>{children}</div>}
    </div>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
export const labels: Record<string, string> = {
  open: "Aberta",
  awarded: "Contratado",
  in_progress: "Em andamento",
  completed: "Concluído",
  cancelled: "Cancelado",
  expired: "Expirado",
  sent: "Enviada",
  accepted: "Aceita",
  rejected: "Recusada",
  withdrawn: "Retirada",
  pending: "Pendente",
  confirmed: "Confirmado",
  absent: "Ausente",
  active: "Ativo",
  suspended: "Suspenso",
  hidden: "Oculto",
  deactivated: "Desativado",
  deleted: "Excluído",
  available: "Disponível",
  busy: "Ocupado",
  unavailable: "Indisponível",
  reviewing: "Em análise",
  resolved: "Resolvido",
  dismissed: "Arquivado",
  received: "Recebido",
  visible: "Visível",
  removed: "Removido",
  approved: "Aprovado",
};
export function Badge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{labels[status] ?? status}</span>;
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactElement;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}
export function CategorySelect({
  name = "categoryId",
  defaultValue = "",
  required = true,
  onChange,
}: {
  name?: string;
  defaultValue?: string | number;
  required?: boolean;
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState(String(defaultValue));
  const q = useQuery({
    queryKey: ["categories"],
    queryFn: () => api<Category[]>("/categories"),
  });
  return (
    <>
      <select
        name={name}
        required={required}
        value={value}
        disabled={q.isPending || !!q.error}
        onChange={(e) => {
          setValue(e.target.value);
          onChange?.(e.target.value);
        }}
      >
        <option value="">
          {q.isPending ? "Carregando categorias…" : "Selecione uma categoria"}
        </option>
        {q.data?.data.map((c) => (
          <optgroup key={c.id} label={c.name}>
            <option value={c.id}>{c.name} — geral</option>
            {c.subcategories?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {q.error && <ErrorNotice error={q.error} retry={() => q.refetch()} />}
    </>
  );
}
export function Pagination({
  meta,
  page,
  onChange,
}: {
  meta?: PageMeta;
  page: number;
  onChange: (page: number) => void;
}) {
  if (!meta?.totalPages || meta.totalPages < 2) return null;
  return (
    <nav aria-label="Paginação" className="pagination">
      <button
        className="btn secondary"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Anterior
      </button>
      <span>
        Página {page} de {meta.totalPages}
      </span>
      <button
        className="btn secondary"
        disabled={page >= meta.totalPages}
        onClick={() => onChange(page + 1)}
      >
        Próxima
      </button>
    </nav>
  );
}

// Cada formulário mantém sua chave durante falhas de rede; uma nova intenção usa uma nova chave.
export function ApiForm({
  path,
  method = "POST",
  build,
  children,
  submit = "Salvar",
  onSuccess,
  className = "form-grid",
  idempotent = false,
  successMessage = "Alterações salvas com sucesso.",
}: {
  path: string;
  method?: string;
  build: (data: FormData) => unknown | Promise<unknown>;
  children: React.ReactNode;
  submit?: string;
  onSuccess?: (data: unknown) => void;
  className?: string;
  idempotent?: boolean;
  successMessage?: string | false;
}) {
  const client = useQueryClient();
  const key = useRef<string | null>(null);
  const prepared = useRef<{ body: unknown } | null>(null);
  const mutation = useMutation({
    mutationFn: async (form: HTMLFormElement) => {
      key.current ??= crypto.randomUUID();
      prepared.current ??= { body: await build(new FormData(form)) };
      return api<unknown>(path, {
        method,
        body: prepared.current.body,
        ...(idempotent ? { idempotencyKey: key.current } : {}),
      });
    },
    onSuccess: (result) => {
      key.current = null;
      prepared.current = null;
      void client.invalidateQueries();
      onSuccess?.(result.data);
    },
  });
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (!mutation.isPending) mutation.mutate(e.currentTarget);
      }}
      onChange={() => {
        key.current = null;
        prepared.current = null;
        mutation.reset();
      }}
    >
      <fieldset disabled={mutation.isPending}>{children}</fieldset>
      {mutation.error && <ErrorNotice error={mutation.error} />}
      {mutation.isSuccess && successMessage && (
        <p className="notice success" role="status">
          {successMessage}
        </p>
      )}
      <button className="btn" disabled={mutation.isPending}>
        {mutation.isPending ? "Salvando…" : submit}
      </button>
    </form>
  );
}
export function Action({
  path,
  children,
  body = {},
  method = "POST",
  confirm,
  onSuccess,
}: {
  path: string;
  children: React.ReactNode;
  body?: unknown;
  method?: string;
  confirm?: string;
  onSuccess?: () => void;
}) {
  const client = useQueryClient();
  const key = useRef<string | null>(null);
  const m = useMutation({
    mutationFn: () => {
      key.current ??= crypto.randomUUID();
      return api(path, { method, body, idempotencyKey: key.current });
    },
    onSuccess: () => {
      key.current = null;
      void client.invalidateQueries();
      onSuccess?.();
    },
  });
  return (
    <span className="action">
      <button
        className="btn secondary"
        disabled={m.isPending || m.isSuccess}
        onClick={() => {
          if (!confirm || window.confirm(confirm)) m.mutate();
        }}
      >
        {m.isPending ? "Aguarde…" : m.isSuccess ? "Concluído" : children}
      </button>
      {m.error && <ErrorNotice error={m.error} />}
    </span>
  );
}
export const str = (f: FormData, name: string) =>
  String(f.get(name) ?? "").trim();
export const num = (f: FormData, name: string) => Number(str(f, name));
export async function upload(file: File, purpose: string) {
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new Error("Selecione um arquivo de até 5 MB.");
  const result = await api<{ id: string }>(`/files?purpose=${purpose}`, {
    method: "POST",
    body: file,
    headers: { "Content-Type": file.type },
  });
  return result.data.id;
}
