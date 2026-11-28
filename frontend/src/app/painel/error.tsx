"use client";
import { ErrorNotice } from "@/components/ui";
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main className="public-content">
      <h1>Não foi possível carregar sua área</h1>
      <ErrorNotice error={error} retry={reset} />
    </main>
  );
}
