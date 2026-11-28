import { AuthFlow } from "@/components/auth-flow";
export default async function Page({
  params,
}: {
  params: Promise<{ token?: string[] }>;
}) {
  return <AuthFlow mode="reset" token={(await params).token?.[0]} />;
}
