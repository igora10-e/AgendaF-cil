import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const returnTo = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (!request.cookies.get("agenda_session")?.value) {
    const destination = new URL("/entrar", request.url);
    destination.searchParams.set("next", returnTo);
    return NextResponse.redirect(destination);
  }
  // Este sinal só preserva a rota de retorno. A sessão e os papéis são validados novamente pela API.
  const headers = new Headers(request.headers);
  headers.set("x-agenda-return-to", returnTo);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/painel/:path*" };
