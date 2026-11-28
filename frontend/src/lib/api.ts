import type { Envelope } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public requestId?: string,
    public details?: { field: string; message: string }[],
  ) {
    super(message);
  }
}

export function csrfCookie(): string | undefined {
  return document.cookie
    .split("; ")
    .find((entry) => entry.startsWith("agenda_csrf="))
    ?.slice("agenda_csrf=".length);
}

type Options = Omit<RequestInit, "body"> & {
  body?: unknown;
  idempotencyKey?: string;
};
export async function api<T>(
  path: string,
  options: Options = {},
): Promise<Envelope<T>> {
  const { body, idempotencyKey, ...init } = options;
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  const method = (init.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    let csrf = csrfCookie();
    // A sessão pode sobreviver ao cookie CSRF. Recupere-o antes da escrita, sem repetir mutações.
    const publicAuth = new Set([
      "/auth/login",
      "/auth/register",
      "/auth/password/forgot",
      "/auth/password/reset",
      "/auth/email/verify",
      "/auth/google",
      "/auth/google/link/confirm",
    ]);
    if (!csrf && !publicAuth.has(path)) {
      try {
        const res = await fetch("/api/v1/auth/csrf", {
          credentials: "include",
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) csrf = (await res.json()).data.csrfToken;
      } catch {
        throw new ApiError(
          "Não foi possível validar a sessão. Tente novamente.",
          0,
          "NETWORK_ERROR",
        );
      }
    }
    if (csrf) headers.set("X-CSRF-Token", decodeURIComponent(csrf));
  }
  const binary = body instanceof Blob;
  if (body !== undefined && !binary)
    headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      ...init,
      method,
      headers,
      credentials: "include",
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(20000),
      ...(body !== undefined
        ? { body: binary ? body : JSON.stringify(body) }
        : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new ApiError(
      "Não foi possível conectar. Verifique sua conexão e tente novamente.",
      0,
      "NETWORK_ERROR",
    );
  }
  if (response.status === 204) return { data: undefined as T };
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = result?.error;
    throw new ApiError(
      error?.message ?? "Não foi possível concluir a operação.",
      response.status,
      error?.code ?? "HTTP_ERROR",
      error?.requestId ?? response.headers.get("X-Request-Id"),
      error?.details,
    );
  }
  return result as Envelope<T>;
}

export function safeNext(
  value: string | null | undefined,
  fallback = "/painel",
) {
  return value &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !/[\\\u0000-\u0020]/.test(value)
    ? value
    : fallback;
}

export const money = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );
export const dateTime = (date: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(date));
export const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  );
export const can = (
  provider: { memberRole?: string; memberPermissions?: string[] } | undefined,
  permission: string,
) =>
  !!provider &&
  (["owner", "manager"].includes(provider.memberRole ?? "") ||
    (provider.memberPermissions ?? []).includes(permission));
