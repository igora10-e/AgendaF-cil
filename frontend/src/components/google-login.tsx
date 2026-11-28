"use client";

import Script from "next/script";
import { useRef, useState } from "react";
import { api, safeNext } from "@/lib/api";
import { ErrorNotice } from "./ui";

type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (result: { credential: string }) => void;
      }) => void;
      renderButton: (
        element: HTMLElement,
        options: { theme: string; size: string; width: number; locale: string },
      ) => void;
    };
  };
};

export function GoogleLogin() {
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [accepted, setAccepted] = useState(false);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId)
    return (
      <p className="muted text-sm">
        O acesso com Google será disponibilizado após a configuração do serviço.
      </p>
    );
  function initialize() {
    const google = (window as unknown as { google?: GoogleIdentity }).google;
    if (!google || !target.current) return;
    google.accounts.id.initialize({
      client_id: clientId!,
      callback: async ({ credential }) => {
        try {
          await api("/auth/google", {
            method: "POST",
            body: { idToken: credential, acceptTerms: true, clientType: "web" },
          });
          window.location.assign(
            safeNext(new URLSearchParams(window.location.search).get("next")),
          );
        } catch (error) {
          setError(error);
        }
      },
    });
    google.accounts.id.renderButton(target.current, {
      theme: "outline",
      size: "large",
      width: 320,
      locale: "pt-BR",
    });
  }
  return (
    <div className="space-y-3">
      <label className="check">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
        />
        Li e aceito os termos e a política de privacidade para continuar com
        Google.
      </label>
      {accepted && (
        <>
          <Script
            src="https://accounts.google.com/gsi/client"
            onReady={initialize}
            onError={() =>
              setError(
                new Error("Não foi possível carregar o acesso com Google."),
              )
            }
          />
          <div ref={target} />
        </>
      )}
      {error ? <ErrorNotice error={error} /> : null}
    </div>
  );
}
