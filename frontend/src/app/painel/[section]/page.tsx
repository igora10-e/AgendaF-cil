import { notFound } from "next/navigation";
import { RequestsList, ContractsList } from "@/components/marketplace";
import {
  Favorites,
  Messages,
  Notifications,
  AccountSettings,
} from "@/components/account";
import { Appointments } from "@/components/scheduling";
export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  switch ((await params).section) {
    case "solicitacoes":
      return <RequestsList />;
    case "contratos":
      return <ContractsList />;
    case "favoritos":
      return <Favorites />;
    case "mensagens":
      return <Messages />;
    case "notificacoes":
      return <Notifications />;
    case "configuracoes":
      return <AccountSettings />;
    case "agenda":
      return <Appointments />;
    default:
      notFound();
  }
}
