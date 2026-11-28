import { requireUser } from "@/lib/server-auth";
import { Suspense } from "react";
import { Loading } from "@/components/ui";
// O bloqueio por papel pode deliberadamente impedir a renderização dos segmentos filhos.
export const instant = false;
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <AdminGuard>{children}</AdminGuard>
    </Suspense>
  );
}
async function AdminGuard({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!user.roles.includes("admin"))
    return (
      <section className="panel">
        <h1>Acesso restrito</h1>
        <p>Esta área exige uma conta administrativa.</p>
      </section>
    );
  return children;
}
