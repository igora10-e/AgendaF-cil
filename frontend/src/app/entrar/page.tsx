"use client";

import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/dm-sans/800.css";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarCheck, Eye, EyeOff } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api, safeNext } from "@/lib/api";
import { ErrorNotice } from "@/components/ui";
import { GoogleLogin } from "@/components/google-login";

export default function LoginPage() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"email" | "password">("email");
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () =>
      api("/auth/login", {
        method: "POST",
        body: { email, password, clientType: "web" },
      }),
    onSuccess: () =>
      window.location.assign(
        safeNext(new URLSearchParams(window.location.search).get("next")),
      ),
  });

  const inputStyle =
    "h-10 w-full rounded-xl border border-[#e4e3e2] bg-[#f0f0f0] px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#172b29]";

  const buttonStyle =
    "flex h-11 w-full items-center justify-center rounded-full bg-[#172b29] text-sm font-bold text-white transition-colors hover:bg-[#115e59] disabled:opacity-50";

  return (
    <div
      className="min-h-svh bg-[#fafafa] text-[#172b29] lg:grid lg:grid-cols-2"
      style={{ fontFamily: '"DM Sans", sans-serif' }}
    >
      <aside className="hidden p-6 lg:flex">
        <div className="relative flex w-full flex-col overflow-hidden rounded-[24px] bg-[#99e2d0] p-10">
          <Link
            href="/"
            className="flex items-center gap-2 text-2xl font-extrabold"
          >
            <CalendarCheck size={27} />
            AgendaFácil
          </Link>

          <div className="flex flex-1 flex-col justify-center">
            <h2 className="max-w-[520px] text-[48px] font-extrabold leading-[1.05] tracking-[-2px]">
              Grandes soluções começam com boas conexões.
            </h2>

            <p className="mt-4 max-w-[460px] text-[18px] leading-relaxed">
              Encontre profissionais e empresas para facilitar o seu dia a dia.
            </p>
          </div>

          <div className="pointer-events-none absolute bottom-4 right-5 h-[205px] w-[180px]">
            <Image
              src="/images/mascote-agendafacil-verde.png"
              alt="Mascote AgendaFácil"
              fill
              sizes="180px"
              className="object-contain object-bottom"
              priority
            />
          </div>
          <footer className="text-xs text-black/40">© 2026 AgendaFácil</footer>
        </div>
      </aside>

      <main className="flex min-h-svh items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm space-y-6">
          <Link
            href="/"
            className="mb-8 flex items-center gap-2 text-2xl font-extrabold lg:hidden"
          >
            <CalendarCheck size={27} />
            AgendaFácil
          </Link>

          <div className="space-y-2">
            <h1 className="text-[30px] font-extrabold leading-9 tracking-[-0.75px]">
              {step === "email" ? "Bem-vindo de volta" : "Digite sua senha"}
            </h1>

            <p className="text-sm leading-5 text-[#625a50]">
              {step === "email"
                ? "Use seu e-mail para acessar sua conta."
                : "Acesse sua conta no AgendaFácil."}
            </p>
          </div>

          {step === "email" ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                setStep("password");
              }}
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor="email" className="text-sm font-medium">
                  E-mail
                </label>

                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="voce@exemplo.com.br"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  className={inputStyle}
                />
              </div>

              <button type="submit" className={buttonStyle}>
                Continuar
              </button>
            </form>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!login.isPending) login.mutate();
              }}
            >
              <div className="flex items-center justify-between gap-3 rounded-xl border border-black/10 px-3 py-3">
                <span className="truncate text-sm">{email}</span>

                <button
                  type="button"
                  onClick={() => setStep("email")}
                  className="text-sm font-bold"
                >
                  Trocar
                </button>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password" className="text-sm font-medium">
                  Senha
                </label>

                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="Digite sua senha"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    maxLength={128}
                    className={`${inputStyle} pr-11`}
                  />

                  <button
                    type="button"
                    aria-label={
                      showPassword ? "Ocultar senha" : "Mostrar senha"
                    }
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 px-3 text-[#625a50]"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {login.error && <ErrorNotice error={login.error} />}
              <button disabled={login.isPending} className={buttonStyle}>
                {login.isPending ? "Entrando…" : "Entrar"}
              </button>

              <Link
                className="block text-center text-sm font-semibold text-[#115e59]"
                href="/recuperar-senha"
              >
                Esqueci minha senha
              </Link>
            </form>
          )}

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-black/15" />
            <span className="text-xs text-[#625a50]">ou continue com</span>
            <div className="h-px flex-1 bg-black/15" />
          </div>

          <GoogleLogin />
          <p className="text-center text-sm">
            Ainda não tem conta?{" "}
            <Link
              className="font-bold text-[#115e59]"
              href={`/cadastro?next=${encodeURIComponent(safeNext(params.get("next")))}`}
            >
              Criar conta
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
