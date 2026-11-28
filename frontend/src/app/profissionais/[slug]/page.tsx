import { PublicProfile } from "@/components/discovery";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return <PublicProfile slug={(await params).slug} />;
}
