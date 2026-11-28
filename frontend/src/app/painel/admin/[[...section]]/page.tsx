import { AdminPage } from "@/components/admin";
// A guarda administrativa pode suprimir este segmento quando o usuário não tem o papel exigido.
export const instant = false;
export default async function Page({
  params,
}: {
  params: Promise<{ section?: string[] }>;
}) {
  return <AdminPage section={(await params).section?.[0]} />;
}
