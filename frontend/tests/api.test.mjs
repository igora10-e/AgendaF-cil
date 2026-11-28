import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(
  new URL("../src/lib/api.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
}).outputText;
const { api, ApiError, safeNext } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);

async function browser(cookie, fetcher, fn) {
  const oldFetch = globalThis.fetch;
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { cookie },
  });
  globalThis.fetch = fetcher;
  try {
    await fn();
  } finally {
    globalThis.fetch = oldFetch;
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
    else delete globalThis.document;
  }
}

test("escritas usam cookie, CSRF, mesma origem e idempotência sem expor token de sessão", async () => {
  await browser(
    "agenda_csrf=csrf-teste",
    async (url, options) => {
      assert.equal(url, "/api/v1/requests");
      assert.equal(options.credentials, "include");
      assert.equal(options.cache, "no-store");
      assert.equal(options.headers.get("X-CSRF-Token"), "csrf-teste");
      assert.equal(options.headers.get("Idempotency-Key"), "request-1");
      assert.equal(options.headers.has("Authorization"), false);
      assert.deepEqual(JSON.parse(options.body), { title: "Instalação" });
      return Response.json({ data: { id: 42 } }, { status: 201 });
    },
    async () =>
      assert.equal(
        (
          await api("/requests", {
            method: "POST",
            body: { title: "Instalação" },
            idempotencyKey: "request-1",
          })
        ).data.id,
        42,
      ),
  );
});

test("recupera CSRF antes de escrever e nunca repete mutação que falhou", async () => {
  const calls = [];
  await browser(
    "",
    async (url, options) => {
      calls.push(url);
      if (url.endsWith("/csrf"))
        return Response.json({ data: { csrfToken: "renovado" } });
      assert.equal(options.headers.get("X-CSRF-Token"), "renovado");
      return Response.json(
        {
          error: {
            code: "SLOT_UNAVAILABLE",
            message: "Horário ocupado.",
            requestId: "ref-123",
          },
        },
        { status: 409 },
      );
    },
    async () =>
      await assert.rejects(
        api("/appointments", { method: "POST", body: {} }),
        (error) =>
          error instanceof ApiError &&
          error.code === "SLOT_UNAVAILABLE" &&
          error.requestId === "ref-123",
      ),
  );
  assert.equal(calls.length, 2);
});

test("uploads mantêm corpo binário e respostas 204 não exigem JSON", async () => {
  const file = new Blob(["imagem"]);
  await browser(
    "agenda_csrf=teste",
    async (_, options) => {
      assert.equal(options.body, file);
      assert.equal(options.headers.get("Content-Type"), "image/png");
      return new Response(null, { status: 204 });
    },
    async () =>
      assert.deepEqual(
        await api("/files?purpose=avatar", {
          method: "POST",
          body: file,
          headers: { "Content-Type": "image/png" },
        }),
        { data: undefined },
      ),
  );
});

test("alterações de conta também recuperam o CSRF após perda do cookie", async () => {
  let calls = 0;
  await browser(
    "",
    async (url, options) => {
      calls++;
      if (url.endsWith("/csrf"))
        return Response.json({ data: { csrfToken: "csrf-novo" } });
      assert.equal(options.headers.get("X-CSRF-Token"), "csrf-novo");
      return Response.json({ data: { ok: true } });
    },
    async () => {
      await api("/auth/password/change", {
        method: "POST",
        body: { currentPassword: "teste", newPassword: "nova-senha-de-teste" },
      });
    },
  );
  assert.equal(calls, 2);
});

test("falhas de rede e HTTP são apresentadas sem fabricar resultados", async () => {
  await browser(
    "",
    async () => {
      throw new TypeError("fetch failed");
    },
    async () =>
      await assert.rejects(
        api("/categories"),
        (e) => e.code === "NETWORK_ERROR",
      ),
  );
  await browser(
    "",
    async () => new Response("Bad gateway", { status: 502 }),
    async () =>
      await assert.rejects(
        api("/categories"),
        (e) => e.status === 502 && e.code === "HTTP_ERROR",
      ),
  );
});

test("retorno após login recusa redirecionamentos externos e caracteres de controle", () => {
  for (const value of [
    "https://site.invalid",
    "//site.invalid",
    "/\\site.invalid",
    "/\nsite",
    null,
  ])
    assert.equal(safeNext(value), "/painel");
  assert.equal(
    safeNext("/painel/solicitacoes/42?aba=propostas"),
    "/painel/solicitacoes/42?aba=propostas",
  );
});
