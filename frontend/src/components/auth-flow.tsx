"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNext } from "@/lib/api";
import { ApiForm, Field, Logo, str } from "./ui";

type Mode = "register" | "forgot" | "reset" | "verify" | "link";
const content: Record<Mode, [string, string]> = {
  register: [
    "Conexões que facilitam sua vida.",
    "Uma conta para encontrar profissionais e também oferecer seus serviços.",
  ],
  forgot: [
    "Recuperar acesso",
    "Informe seu e-mail. Se houver uma conta, enviaremos as instruções de recuperação.",
  ],
  reset: [
    "Crie uma nova senha",
    "Escolha uma senha de pelo menos 8 caracteres. Suas sessões anteriores serão encerradas.",
  ],
  verify: [
    "Confirme seu e-mail",
    "Confirme para manter sua conta e seus contatos atualizados.",
  ],
  link: [
    "Vincular conta Google",
    "Confirme somente se você solicitou este vínculo. Depois, entre novamente.",
  ],
};

export function AuthFlow({ mode, token = "" }: { mode: Mode; token?: string }) {
  const params = useSearchParams();
  const loginHref = `/entrar?next=${encodeURIComponent(safeNext(params.get("next")))}`;
  const [done, setDone] = useState(false);
  const [title, description] = content[mode];
  const path = {
    register: "/auth/register",
    forgot: "/auth/password/forgot",
    reset: "/auth/password/reset",
    verify: "/auth/email/verify",
    link: "/auth/google/link/confirm",
  }[mode];
  const hasToken = ["reset", "verify", "link"].includes(mode);
  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <Logo />
        <div>
          <p className="eyebrow">PESSOAS, PROFISSIONAIS E EMPRESAS</p>
          <h2>Mais tempo para o que importa.</h2>
          <p>
            Encontre boas conexões. Transforme planos em serviços bem feitos.
          </p>
        </div>
        <Image
          src="/images/mascote-agendafacil-verde.png"
          width={180}
          height={205}
          alt="Mascote AgendaFácil"
        />
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <Logo />
          <h1>{title}</h1>
          <p className="muted">{description}</p>
          {done ? (
            <div className="notice success" role="status">
              {mode === "register"
                ? "Se os dados forem válidos, enviaremos um e-mail de confirmação. Você já pode tentar entrar."
                : mode === "forgot"
                  ? "Se este e-mail estiver cadastrado, você receberá um link. Confira também o spam."
                  : "Pronto! Sua solicitação foi concluída. Você pode entrar na sua conta."}
            </div>
          ) : hasToken && !token ? (
            <p className="notice">
              Abra o link completo recebido por e-mail.{" "}
              {mode === "reset" && (
                <Link href="/recuperar-senha" className="text-link">
                  Solicitar novo link
                </Link>
              )}
            </p>
          ) : (
            <ApiForm
              path={path}
              submit={
                mode === "register"
                  ? "Criar minha conta"
                  : mode === "forgot"
                    ? "Enviar instruções"
                    : mode === "reset"
                      ? "Redefinir senha"
                      : "Confirmar"
              }
              build={(f) => {
                if (mode === "register")
                  return {
                    name: str(f, "name"),
                    email: str(f, "email"),
                    phone: str(f, "phone"),
                    password: String(f.get("password")),
                    acceptTerms: f.get("terms") === "on",
                  };
                if (mode === "forgot") return { email: str(f, "email") };
                if (mode === "reset") {
                  if (f.get("password") !== f.get("confirmPassword"))
                    throw new Error("As senhas precisam ser iguais.");
                  return { token, password: String(f.get("password")) };
                }
                return { token };
              }}
              onSuccess={() => setDone(true)}
            >
              {mode === "register" && (
                <Field label="Nome completo">
                  <input
                    name="name"
                    autoComplete="name"
                    minLength={2}
                    maxLength={100}
                    required
                  />
                </Field>
              )}
              {["register", "forgot"].includes(mode) && (
                <Field label="E-mail">
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                  />
                </Field>
              )}
              {mode === "register" && (
                <Field label="Telefone com DDD">
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel-national"
                    placeholder="(11) 99999-9999"
                    required
                  />
                </Field>
              )}
              {["register", "reset"].includes(mode) && (
                <Field label="Senha" hint="De 8 a 128 caracteres.">
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </Field>
              )}
              {mode === "reset" && (
                <Field label="Confirmar senha">
                  <input
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </Field>
              )}
              {mode === "register" && (
                <label className="check">
                  <input name="terms" type="checkbox" required />
                  <span>
                    Li e aceito os{" "}
                    <Link className="text-link" href="/termos" target="_blank">
                      termos de uso
                    </Link>{" "}
                    e a{" "}
                    <Link
                      className="text-link"
                      href="/privacidade"
                      target="_blank"
                    >
                      política de privacidade
                    </Link>
                    .
                  </span>
                </label>
              )}
            </ApiForm>
          )}
          <Link className="text-link" href={loginHref}>
            Voltar para entrar
          </Link>
        </div>
      </main>
    </div>
  );
}
