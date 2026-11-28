/** Integração HTTP com Next + API efêmera; recusa qualquer API sem o marcador exclusivo de QA. */
import assert from "node:assert/strict";
if (!process.argv.includes("--ephemeral"))
  throw new Error("Use --ephemeral com o servidor tests/preview-server.js.");
const base = "http://127.0.0.1:3001";
const ready = await fetch(`${base}/api/ready`);
assert.equal(
  ready.headers.get("X-Agenda-QA"),
  "ephemeral",
  "Recusado: o frontend não aponta para a API isolada de QA. Nenhuma escrita foi realizada.",
);
assert.equal(ready.status, 200);

class Client {
  cookies = new Map();
  async request(path, { method = "GET", body, csrf = true } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: base,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(csrf && this.cookies.has("agenda_csrf")
          ? { "X-CSRF-Token": this.cookies.get("agenda_csrf") }
          : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0];
      const i = pair.indexOf("=");
      if (pair.slice(i + 1))
        this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
      else this.cookies.delete(pair.slice(0, i));
    }
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      /* HTML */
    }
    return { status: response.status, headers: response.headers, text, json };
  }
  async api(path, method = "GET", body) {
    const r = await this.request(`/api/v1${path}`, { method, body });
    assert.ok(
      r.status >= 200 && r.status < 300,
      `${method} ${path}: ${r.status} ${r.json?.error?.code ?? ""}`,
    );
    return r.json?.data;
  }
}
const anonymous = new Client();
for (const path of [
  "/",
  "/entrar",
  "/cadastro",
  "/buscar",
  "/profissionais/marina-servicos",
  "/recuperar-senha",
  "/verificar-email",
  "/redefinir",
  "/vincular-google",
  "/termos",
  "/privacidade",
]) {
  assert.equal((await anonymous.request(path)).status, 200, path);
}
assert.equal((await anonymous.request("/api/v1/auth/me")).status, 401);
const protectedPage = await anonymous.request("/painel");
assert.ok(
  protectedPage.headers.get("location")?.includes("/entrar") ||
    protectedPage.text.includes("/entrar?next="),
);
assert.ok(!protectedPage.text.includes("Olá, Ana"));

const customer = new Client();
const professional = new Client();
const login = await customer.request("/api/v1/auth/login", {
  method: "POST",
  body: {
    email: "cliente@agendafacil.test",
    password: "AgendaTeste2026!",
    clientType: "web",
  },
});
assert.equal(login.status, 200);
assert.ok(
  login.headers
    .getSetCookie()
    .some(
      (cookie) =>
        cookie.startsWith("agenda_session=") && /HttpOnly/i.test(cookie),
    ),
);
assert.equal(login.json.data.token, undefined);
await professional.api("/auth/login", "POST", {
  email: "profissional@agendafacil.test",
  password: "AgendaTeste2026!",
  clientType: "web",
});
const me = await customer.api("/auth/me");
assert.equal(me.name, "Ana Lima");
const providers = await professional.api("/providers/me");
const provider = providers[0];
assert.equal(
  (
    await customer.request(`/api/v1/me/favorites/${provider.id}`, {
      method: "PUT",
      body: {},
      csrf: false,
    })
  ).status,
  403,
);
await customer.api(`/me/favorites/${provider.id}`, "PUT", {});
assert.equal((await customer.api("/me/favorites"))[0].id, provider.id);
assert.equal((await customer.request("/api/v1/admin/metrics")).status, 403);
assert.ok(
  (await customer.request("/painel/admin")).text.includes("Acesso restrito"),
);
assert.ok((await professional.api("/admin/metrics")).totals.users >= 2);

const request = await customer.api("/requests", "POST", {
  title: "Teste integrado de contratação",
  description:
    "Instalação de luminárias para validar o fluxo completo da integração.",
  categoryId: 1,
  city: "São Paulo",
  state: "SP",
  modality: "home",
});
assert.ok(
  (await professional.api(`/opportunities?providerId=${provider.id}`)).some(
    (r) => r.id === request.id,
  ),
);
const proposal = await professional.api(
  `/requests/${request.id}/proposals`,
  "POST",
  {
    providerId: provider.id,
    priceCents: 36000,
    executionDays: 3,
    conditions: "Horário a combinar.",
  },
);
assert.equal(
  (await customer.api(`/requests/${request.id}/proposals`))[0].priceCents,
  36000,
);
const contract = await customer.api(
  `/proposals/${proposal.id}/accept`,
  "POST",
  {},
);
const services = await professional.api(`/providers/${provider.id}/services`);
let slots;
for (let n = 1; n <= 14; n++) {
  const day = new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const result = await customer.api(
    `/booking/slots?providerId=${provider.id}&serviceIds=${services[0].id}&day=${day}`,
  );
  if (result.slots.length) {
    slots = result.slots;
    break;
  }
}
assert.ok(slots?.length);
const appointment = await customer.api("/appointments", "POST", {
  providerId: provider.id,
  contractId: contract.id,
  serviceIds: [services[0].id],
  startsAt: slots[0],
});
assert.equal(appointment.totalCents, 36000);
assert.equal(appointment.contractId, contract.id);
const conversation = await customer.api("/conversations", "POST", {
  providerId: provider.id,
  contractId: contract.id,
});
await customer.api(`/conversations/${conversation.id}/messages`, "POST", {
  body: "Podemos confirmar os detalhes do atendimento?",
});
assert.equal(
  (await professional.api(`/conversations/${conversation.id}/messages`)).length,
  1,
);
assert.ok((await customer.api("/notifications")).length > 0);

for (const path of [
  "/painel",
  "/painel/solicitacoes",
  `/painel/solicitacoes/${request.id}`,
  "/painel/contratos",
  `/painel/contratos/${contract.id}`,
  "/painel/agenda",
  "/painel/favoritos",
  "/painel/mensagens",
  "/painel/notificacoes",
  "/painel/configuracoes",
]) {
  assert.equal((await customer.request(path)).status, 200, path);
}
for (const section of [
  "",
  "/oportunidades",
  "/propostas",
  "/servicos",
  "/agenda",
  "/financeiro",
  "/portfolio",
  "/avaliacoes",
  "/perfil",
])
  assert.equal(
    (await professional.request(`/painel/profissional${section}`)).status,
    200,
    section,
  );
await customer.api("/auth/logout", "POST", {});
assert.equal((await customer.request("/api/v1/auth/me")).status, 401);
console.log(
  "OK: páginas públicas/protegidas, HttpOnly, CSRF, papéis, favoritos, solicitação → proposta → aceite → agendamento, mensagens, notificações, sessão e logout pela origem Next.js.",
);
