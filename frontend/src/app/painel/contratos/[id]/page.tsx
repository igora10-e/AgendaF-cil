import { ContractDetail } from "@/components/marketplace";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <ContractDetail id={(await params).id} />;
}
