"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  ClipboardList,
  CalendarDays,
  FileCheck2,
  Heart,
  MessageCircle,
  Bell,
  Settings,
  BriefcaseBusiness,
  Search,
  LogOut,
  Menu,
  X,
  Wallet,
  Star,
  Images,
  UserRound,
  ShieldCheck,
  FileText,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Conversation, Provider, User } from "@/lib/types";
import { Action, Logo } from "./ui";

type WorkspaceValue = {
  user: User;
  provider?: Provider;
  providerId?: number;
  providerLoading: boolean;
  providerError: unknown;
  refresh: () => void;
};
const Context = createContext<WorkspaceValue | null>(null);
export function useWorkspace() {
  const context = useContext(Context);
  if (!context) throw new Error("Área autenticada indisponível.");
  return context;
}

const common = [
  ["/painel", "Visão geral", LayoutDashboard],
  ["/painel/solicitacoes", "Minhas solicitações", ClipboardList],
  ["/painel/contratos", "Contratações", FileCheck2],
  ["/painel/agenda", "Agendamentos", CalendarDays],
  ["/painel/favoritos", "Favoritos", Heart],
  ["/painel/notificacoes", "Notificações", Bell],
  ["/painel/configuracoes", "Minha conta", Settings],
] as const;
const professional = [
  ["/painel/profissional", "Visão profissional", LayoutDashboard],
  ["/painel/profissional/oportunidades", "Oportunidades", Search],
  ["/painel/profissional/propostas", "Minhas propostas", FileText],
  ["/painel/profissional/agenda", "Minha agenda", CalendarDays],
  ["/painel/profissional/servicos", "Meus serviços", BriefcaseBusiness],
  ["/painel/profissional/financeiro", "Financeiro", Wallet],
  ["/painel/profissional/avaliacoes", "Avaliações", Star],
  ["/painel/profissional/portfolio", "Portfólio", Images],
  ["/painel/profissional/perfil", "Perfil e configurações", UserRound],
] as const;

export function Workspace({
  initialUser,
  children,
}: {
  initialUser: User;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const path = usePathname();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number>();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<User>("/auth/me"),
    initialData: { data: initialUser },
  });
  const providers = useQuery({
    queryKey: ["my-providers"],
    queryFn: () => api<Provider[]>("/providers/me"),
  });
  const count = useQuery({
    queryKey: ["notification-count"],
    queryFn: () => api<{ count: number }>("/notifications/unread-count"),
    refetchInterval: 30000,
  });
  const messages = useQuery({
    queryKey: ["conversations", "unread-count"],
    queryFn: async ({ signal }) => {
      let unread = 0;
      let page = 1;
      let totalPages = 1;
      do {
        const result = await api<Conversation[]>(
          `/conversations?page=${page}&pageSize=100`,
          { signal },
        );
        unread += result.data.reduce((sum, conversation) => sum + (conversation.unreadCount ?? 0), 0);
        totalPages = result.meta?.totalPages ?? 1;
        page += 1;
      } while (page <= totalPages);
      return unread;
    },
    refetchInterval: 30000,
  });
  const unreadMessages = messages.isError ? undefined : messages.data;
  const user = me.data.data;
  const provider =
    providers.data?.data.find((p) => p.id === selected) ??
    providers.data?.data[0];
  const pro = path.startsWith("/painel/profissional");
  return (
    <Context.Provider
      value={{
        user,
        provider,
        providerId: provider?.id,
        providerLoading: providers.isPending,
        providerError: providers.error,
        refresh: () => {
          void client.invalidateQueries();
        },
      }}
    >
      <div className="workspace">
        <aside className={`sidebar ${open ? "is-open" : ""}`}>
          <div className="sidebar-brand">
            <Logo />
            <button
              className="icon-btn mobile-only"
              aria-label="Fechar menu"
              onClick={() => setOpen(false)}
            >
              <X size={22} />
            </button>
          </div>
          <div className="workspace-switch">
            <Link href="/painel" className={!pro ? "active" : ""}>
              Contratar
            </Link>
            <Link href="/painel/profissional" className={pro ? "active" : ""}>
              Oferecer serviços
            </Link>
          </div>
          {pro && !!providers.data?.data.length && (
            <label className="field provider-switch">
              <span>Perfil profissional</span>
              <select
                value={provider?.id ?? ""}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {providers.data.data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav aria-label="Menu principal">
            {(pro ? professional : common).map(([href, label, Icon]) => (
              <Link
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                className={
                  path === href ||
                  (href !== "/painel" &&
                    href !== "/painel/profissional" &&
                    path.startsWith(`${href}/`))
                    ? "active"
                    : ""
                }
              >
                <Icon size={19} />
                <span>{label}</span>
              </Link>
            ))}
            {pro && (
              <>
                <Link href="/painel/notificacoes">
                  <Bell size={19} />
                  Notificações
                </Link>
              </>
            )}
            {user.roles.includes("admin") && (
              <Link href="/painel/admin">
                <ShieldCheck size={19} />
                Administração
              </Link>
            )}
          </nav>
          <div className="sidebar-bottom">
            <Link href="/buscar">
              <Search size={18} />
              Explorar profissionais
            </Link>
            <Action
              path="/auth/logout"
              onSuccess={() => {
                client.clear();
                router.replace("/entrar");
                router.refresh();
              }}
            >
              <LogOut size={17} />
              Sair da conta
            </Action>
          </div>
        </aside>
        {open && (
          <button
            className="menu-backdrop"
            aria-label="Fechar menu"
            onClick={() => setOpen(false)}
          />
        )}
        <div className="workspace-main">
          <header className="workspace-header">
            <button
              className="icon-btn mobile-only"
              aria-label="Abrir menu"
              onClick={() => setOpen(true)}
            >
              <Menu size={23} />
            </button>
            <span className="muted">Seu dia, mais fácil.</span>
            <div>
              <Link
                href="/painel/notificacoes"
                className="notification-link"
                aria-label={`${count.data?.data.count ?? 0} notificações não lidas`}
              >
                <Bell size={21} />
                {!!count.data?.data.count && (
                  <span>{count.data.data.count}</span>
                )}
              </Link>
              <Link
                href="/painel/mensagens"
                className="chat-link"
                aria-current={path === "/painel/mensagens" ? "page" : undefined}
                aria-label={unreadMessages ? `Chat, ${unreadMessages} mensagens não lidas` : "Chat"}
                onClick={() => setOpen(false)}
              >
                <MessageCircle size={21} aria-hidden="true" />
                <span>Chat</span>
                {!!unreadMessages && (
                  <span className="chat-unread" aria-hidden="true">
                    {unreadMessages > 99 ? "99+" : unreadMessages}
                  </span>
                )}
              </Link>
              <Link href="/painel/configuracoes" className="account-name">
                <span className="avatar small">{user.name.charAt(0)}</span>
                <span>{user.name.split(" ")[0]}</span>
              </Link>
            </div>
          </header>
          <main className="workspace-content">
            {!user.emailVerified && (
              <div className="verify-banner">
                <span>
                  Confirme seu e-mail para manter seu contato atualizado.
                </span>
                <Action path="/auth/email/resend">Reenviar confirmação</Action>
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    </Context.Provider>
  );
}
