import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "./types";

export async function requireUser(): Promise<User> {
  const session = (await cookies()).get("agenda_session")?.value;
  const candidate = (await headers()).get("x-agenda-return-to");
  const returnTo =
    candidate?.startsWith("/painel") && !/[\\\u0000-\u0020]/.test(candidate)
      ? candidate
      : "/painel";
  const loginUrl = `/entrar?next=${encodeURIComponent(returnTo)}`;
  if (!session) redirect(loginUrl);
  const base = process.env.API_BASE_URL ?? "http://127.0.0.1:8001";
  const response = await fetch(`${base}/api/v1/auth/me`, {
    headers: { Cookie: `agenda_session=${encodeURIComponent(session)}` },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401) redirect(loginUrl);
  if (!response.ok)
    throw new Error("Não foi possível validar sua sessão. Tente novamente.");
  return (await response.json()).data;
}
