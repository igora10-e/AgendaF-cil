import { Workspace } from "@/components/workspace";
import { requireUser } from "@/lib/server-auth";
import { Suspense } from "react";
import { Loading } from "@/components/ui";
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <SignedInLayout>{children}</SignedInLayout>
    </Suspense>
  );
}
async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <Workspace initialUser={user}>{children}</Workspace>;
}
