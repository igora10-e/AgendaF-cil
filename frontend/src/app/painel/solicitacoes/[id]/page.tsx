import { RequestDetail } from "@/components/marketplace";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <RequestDetail id={(await params).id} />;
}
