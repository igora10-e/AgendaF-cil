import Link from "next/link";
import { Logo } from "@/components/ui";
export default function NotFound() { return <main className="public-content"><Logo /><div className="empty"><h1>Página não encontrada</h1><p>Este endereço não está disponível. Continue pela busca ou pela sua conta.</p><Link href="/buscar" className="btn">Encontrar profissionais</Link></div></main>; }
