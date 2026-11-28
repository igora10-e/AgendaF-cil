import type { Metadata } from "next";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import { Suspense } from "react";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgendaFácil | Encontre profissionais e serviços",
  description: "Encontre profissionais autônomos e empresas, solicite orçamentos e agende serviços.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body><Providers><Suspense fallback={<p className="empty">Carregando AgendaFácil…</p>}>{children}</Suspense></Providers></body>
    </html>
  );
}
