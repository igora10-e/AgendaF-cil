import { ProfessionalPage } from "@/components/professional";
export default async function Page({
  params,
}: {
  params: Promise<{ section?: string[] }>;
}) {
  return <ProfessionalPage section={(await params).section} />;
}
