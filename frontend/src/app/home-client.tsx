"use client";

import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/dm-sans/800.css";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarCheck,
  Search,
  MapPin,
  ChevronRight,
  Wrench,
  Hammer,
  House,
  Sparkles,
  Monitor,
  Paintbrush,
  Droplets,
  Scissors,
  Zap,
  ArrowRight,
  CarFront,
  GraduationCap,
  Camera,
  Palette,
  Handshake,
  BriefcaseBusiness,
  PartyPopper,
  Truck,
  Sprout,
  LayoutGrid,
  MessageSquare,
  ClipboardCheck,
  CalendarDays
} from "lucide-react";

import type { LucideIcon } from "lucide-react";

export type Category = {
  id: number;
  slug: string;
  name: string;
  description: string;
  subcategories?: Category[];
};

const categoryIcons: Record<string, LucideIcon> = {
  "reformas-e-reparos": Hammer,
  "tecnologia": Monitor,
  "assistencia-tecnica": Wrench,
  "beleza-e-estetica": Scissors,
  "limpeza": Sparkles,
  "automoveis": CarFront,
  "educacao": GraduationCap,
  "fotografia": Camera,
  "eventos": PartyPopper,
  "design-e-marketing": Palette,
  "consultoria": Handshake,
  "servicos-empresariais": BriefcaseBusiness,
  "servicos-domesticos": House,
  "transporte-e-mudancas": Truck,
  "jardinagem": Sprout,
  "outros-servicos": LayoutGrid,
};

const services = [
  {
    name: "Diarista",
    category: "Serviços domésticos",
    icon: Sparkles,
    color: "#D9EEE4"
  },
  {
    name: "Eletricista",
    category: "Reformas e reparos",
    icon: Zap,
    color: "#DCE9F5"
  },
  {
    name: "Pintor",
    category: "Reformas e reparos",
    icon: Paintbrush,
    color: "#E7E3F5"
  },
  {
    name: "Encanador",
    category: "Reformas e reparos",
    icon: Droplets,
    color: "#D5EDEB"
  },
  {
    name: "Manicure",
    category: "Beleza e estética",
    icon: Scissors,
    color: "#F2E1E8"
  },
  {
    name: "Manutenção de computadores",
    category: "Tecnologia",
    icon: Monitor,
    color: "#E0E9E7"
  }
];

const normalize = (value: string) =>
  value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const container = "mx-auto w-full max-w-[1440px] px-5 md:px-8";

export default function Home({
  categories,
  categoriesError
}: {
  categories: Category[];
  categoriesError: boolean;
}) {

  const [query, setQuery] = useState("");
  const [city, setCity] = useState("");
  const router = useRouter();
  const [activeCategorySlug, setActiveCategorySlug] = useState<string | null>(null);

  const activeCategory = categories.find(
    category => category.slug === activeCategorySlug
  );

  const filtered = services.filter(service =>
    normalize(service.name + " " + service.category)
      .includes(normalize(query.trim()))
  );

  function openCategory(category: Category) {
    setActiveCategorySlug(category.slug);
    setQuery(category.name);

    document.getElementById("servicos")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  function search(value: string) {
    const params = new URLSearchParams();
    if (value.trim()) params.set("q", value.trim());
    if (city.trim()) params.set("city", city.trim());
    router.push(`/buscar?${params}`);
  }

  return (
    <div
      className="min-h-screen bg-[#fafafa] text-[#172b29]"
      style={{ fontFamily: '"DM Sans", sans-serif' }}
    >

      <div className="flex min-h-10 items-center justify-center bg-[#172b29] px-4 text-center text-sm text-white">
        Conectando pessoas, profissionais e empresas.
      </div>

      <div className="border-b border-black/5 bg-[#e9efed]">
        <nav className={`${container} flex min-h-11 items-center justify-end gap-6 text-sm`}>
          <Link href="/" className="font-semibold">
            Contratar serviços
          </Link>

          <a href="#profissionais">
            Seja um profissional
          </a>
        </nav>
      </div>

      <header className="sticky top-0 z-50 border-b border-black/10 bg-[#fafafa]/95 backdrop-blur-md">
        <div className={`${container} flex min-h-16 flex-wrap items-center justify-between gap-4 py-3`}>

          <Link href="/" className="flex shrink-0 items-center gap-2 text-[24px] font-extrabold tracking-tight">
            <CalendarCheck size={27} />
            AgendaFácil
          </Link>

          <form
            onSubmit={event => {
              event.preventDefault();
              search(query);
            }}
            className="hidden h-11 max-w-[672px] flex-1 items-center rounded-full border border-black/15 bg-[#edf1ef] px-4 md:flex"
          >
            <input
              aria-label="Pesquisar serviços"
              placeholder="Qual serviço você procura?"
              value={query}
              onChange={event => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />

            <button type="submit" aria-label="Pesquisar">
              <Search size={19} />
            </button>
          </form>

          <div className="flex items-center gap-5 text-sm font-bold">
            <Link href="/entrar">Entrar</Link>
            <span className="h-4 w-px bg-black/10" />
            <Link href="/cadastro">Criar conta</Link>
          </div>

        </div>
      </header>

      <nav className="border-b border-black/5">
        <div className={`${container} flex h-12 items-center gap-6 overflow-x-auto whitespace-nowrap text-sm`}>

          <button onClick={() => search("")}>
            Todos os serviços
          </button>

          {categories.map(category => {
            const Icon = categoryIcons[category.slug] ?? LayoutGrid;

            return (
              <button
                key={category.id}
                onClick={() => openCategory(category)}
                className="flex shrink-0 items-center gap-2"
              >
                <Icon size={16} />
                {category.name}
              </button>
            );
          })}

        </div>
      </nav>

      <main>

        <section
          className="relative"
          style={{
            background: "linear-gradient(170deg, #99e2d0 0%, #99e2d0 25%, #e0f5ef 100%)"
          }}
        >
          <div className={`${container} grid min-h-[400px] items-center gap-6 pb-16 pt-8 md:grid-cols-[1.5fr_1fr]`}>

            <div>
              <h1 className="max-w-[780px] text-[42px] font-extrabold leading-[1.02] tracking-[-2px] md:text-[56px] xl:text-[72px] xl:tracking-[-3px]">
                O serviço que você precisa, com o profissional certo.
              </h1>

              <p className="mt-5 max-w-[600px] text-[20px] leading-relaxed text-[#294b45]">
                Encontre profissionais e empresas, compare
                orçamentos e agende serviços em um só lugar.
              </p>
            </div>

            <div className="relative mx-auto h-[220px] w-full max-w-[340px] md:h-[330px]">
              <Image
                src="/images/mascote-agendafacil-verde.png"
                alt="Mascote AgendaFácil"
                fill
                priority
                sizes="(min-width: 768px) 340px, 250px"
                className="object-contain object-bottom"
              />
            </div>

          </div>
        </section>

        <div className={`${container} relative z-10 -mt-9`}>

          <form
            onSubmit={event => {
              event.preventDefault();
              search(query);
            }}
            className="flex min-h-[70px] items-center gap-4 rounded-full border border-black/10 bg-white p-1.5 pl-7 shadow-sm"
          >

            <div
              className="hidden border-r border-black/10 pr-6 sm:block"
            >
              <p className="text-[11px] text-[#575757]">Localização</p>
              <div className="flex items-center gap-1 text-sm">
                <MapPin size={16} />
                <input aria-label="Cidade" placeholder="Sua cidade" value={city} maxLength={100} onChange={(event) => setCity(event.target.value)} className="w-28 bg-transparent outline-none" />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <label htmlFor="service-search" className="block text-[11px] font-semibold">
                O que você precisa
              </label>

              <input
                id="service-search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Ex.: eletricista"
                className="w-full bg-transparent text-base outline-none"
              />
            </div>

            <button
              type="submit"
              aria-label="Pesquisar serviços"
              className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-full bg-[#172b29] text-[#99e2d0] hover:bg-[#115e59]"
            >
              <Search size={25} />
            </button>

          </form>

          <div className="mx-4 flex flex-wrap gap-2 rounded-b-2xl border border-t-0 border-black/10 px-5 pb-4 pt-5">

            {services.slice(0, 5).map(service => (
              <button
                key={service.name}
                onClick={() => search(service.name)}
                className="rounded-full border border-black/15 px-4 py-2 text-sm transition-colors hover:bg-[#e0f5ef]"
              >
                {service.name}
              </button>
            ))}

          </div>

        </div>

        <section id="servicos" className={`${container} scroll-mt-24 py-16`}>

          {activeCategory && (
            <div className="mb-10 rounded-[24px] border border-black/10 bg-white p-6 md:p-8">

              <div className="mb-6 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm text-[#115e59]">
                    Escolha uma especialidade
                  </p>
                  <h2 className="mt-1 text-3xl font-extrabold tracking-tight">
                    {activeCategory.name}
                  </h2>
                </div>

                <button
                  onClick={() => { setActiveCategorySlug(null); setQuery(""); }}
                  className="rounded-full border border-black/10 px-4 py-2 text-sm"
                >
                  Fechar
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {activeCategory.subcategories?.map(subcategory => (
                  <button
                    key={subcategory.id}
                    onClick={() => router.push(`/buscar?category=${encodeURIComponent(subcategory.slug)}${city ? `&city=${encodeURIComponent(city)}` : ""}`)}
                    className="flex items-center justify-between gap-4 rounded-xl border border-black/10 p-4 text-left font-medium transition-colors hover:bg-[#e0f5ef]"
                  >
                    {subcategory.name}
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>

              {!activeCategory.subcategories?.length && (
                <p className="rounded-xl bg-[#eef6f3] p-4 text-sm text-[#575757]">
                  Esta categoria ainda nao possui especialidades cadastradas.
                </p>
              )}

            </div>
          )}

          <div className="mb-6 flex items-center justify-between gap-4">

            <h2 className="text-[30px] font-extrabold tracking-tight md:text-[36px]">
              {query ? "Resultados da seleção" : "Encontre o serviço ideal"}
            </h2>

            {query && (
              <button
                onClick={() => setQuery("")}
                className="text-sm text-[#115e59]"
              >
                Limpar pesquisa
              </button>
            )}

          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">

            {filtered.map(({ name, category, icon: Icon, color }) => (
              <Link
                key={name}
                href={`/buscar?${new URLSearchParams({ q: name, ...(city.trim() ? { city: city.trim() } : {}) })}`}
                className="block overflow-hidden rounded-[22px] border border-black/5 bg-white transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#115e59]"
              >
                <div
                  className="flex aspect-[3/2] items-center justify-center"
                  style={{ backgroundColor: color }}
                >
                  <Icon size={65} strokeWidth={1.5} />
                </div>

                <div className="min-h-[100px] p-4">
                  <h3 className="font-bold">{name}</h3>
                  <p className="mt-1 text-sm text-[#575757]">
                    {category}
                  </p>
                </div>
              </Link>
            ))}

          </div>

          {filtered.length === 0 && (
            <p className="py-8 text-[#575757]">
              Nenhum serviço encontrado nesta seleção inicial.
            </p>
          )}

        </section>

        <section id="categorias" className={`${container} scroll-mt-24 pb-16`}>

          <h2 className="mb-6 text-[36px] font-extrabold tracking-tight">
            Explorar
          </h2>

          {categoriesError && (
            <p className="mb-4 text-sm text-[#575757]">
              Não foi possível carregar as categorias.
            </p>
          )}

          {!categoriesError && categories.length === 0 && (
            <p>Nenhuma categoria disponível.</p>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">

            {categories.map(category => {
              const Icon = categoryIcons[category.slug] ?? LayoutGrid;

              return (
                <button
                  key={category.id}
                  onClick={() => openCategory(category)}
                  className="group relative min-h-[150px] overflow-hidden rounded-[22px] bg-[#e7eeeb] p-5 text-left transition-colors hover:bg-[#d5eae2]"
                >
                  <span className="relative z-10 text-[20px] font-bold">
                    {category.name}
                  </span>

                  <Icon
                    size={75}
                    strokeWidth={1.4}
                    className="absolute bottom-4 right-5 text-[#115e59] opacity-70 transition-transform group-hover:scale-110"
                  />

                  <ChevronRight size={18} className="mt-3" />
                </button>
              );
            })}

          </div>

        </section>

        <section className={`${container} pb-16`}>

          <h2 className="mb-6 text-[36px] font-extrabold tracking-tight">
            Especialidades
          </h2>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">

            {services.map(({ name, icon: Icon, color }) => (
              <button
                key={name}
                onClick={() => search(name)}
                className="rounded-[22px] p-4 transition-all hover:bg-white hover:shadow-md"
              >
                <div
                  className="mx-auto mb-4 flex aspect-square max-w-[150px] items-center justify-center rounded-full"
                  style={{ backgroundColor: color }}
                >
                  <Icon size={65} strokeWidth={1.5} />
                </div>

                <span className="text-sm font-semibold">{name}</span>
              </button>
            ))}

          </div>

        </section>

        <section id="como-funciona" className="bg-[#eef3f1] py-20">

          <div className={container}>

            <h2 className="max-w-[750px] text-[40px] font-extrabold leading-tight tracking-tight md:text-[48px]">
              Encontre o profissional certo de forma simples.
            </h2>

            <p className="mt-4 max-w-[600px] text-lg text-[#575757]">
              Conheça as etapas para solicitar um serviço pelo AgendaFácil.
            </p>

            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">

              {[
                {
                  icon: Search,
                  title: "Encontre o serviço",
                  description: "Pesquise o tipo de serviço que você precisa."
                },
                {
                  icon: MessageSquare,
                  title: "Solicite um orçamento",
                  description: "Informe os detalhes do atendimento."
                },
                {
                  icon: ClipboardCheck,
                  title: "Compare as propostas",
                  description: "Escolha a opção mais adequada para você."
                },
                {
                  icon: CalendarDays,
                  title: "Combine o atendimento",
                  description: "Defina os detalhes com o profissional."
                }
              ].map(({ icon: Icon, title, description }, index) => (
                <article key={title} className="rounded-[24px] bg-white p-6">

                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e0f5ef] font-bold">
                    {index + 1}
                  </span>

                  <h3 className="mt-5 text-xl font-bold">{title}</h3>

                  <p className="mt-2 min-h-[72px] text-sm text-[#575757]">
                    {description}
                  </p>

                  <div className="mt-6 flex h-[150px] items-center justify-center rounded-2xl bg-[#eef6f3]">
                    <Icon size={65} strokeWidth={1.3} className="text-[#115e59]" />
                  </div>

                </article>
              ))}

            </div>

          </div>

        </section>

        <section id="profissionais" className={`${container} scroll-mt-24 py-16`}>

          <div className="flex flex-wrap items-center justify-between gap-6 rounded-[24px] bg-[#99e2d0] p-8 md:p-12">

            <div>
              <h2 className="text-[32px] font-extrabold">
                Seu trabalho merece novas oportunidades.
              </h2>

              <p className="mt-3">
                Uma plataforma para profissionais autônomos e empresas.
              </p>
            </div>

            <Link
              href="/painel/profissional/cadastro"
              className="inline-flex items-center gap-3 rounded-full bg-[#172b29] px-7 py-4 font-bold text-white"
            >
              Fazer parte
              <ArrowRight size={18} />
            </Link>

          </div>

        </section>

      </main>

      <footer className="border-t border-black/10">

        <div className={`${container} flex flex-wrap items-center justify-between gap-4 py-8`}>

          <Link href="/" className="flex items-center gap-2 text-xl font-extrabold">
            <CalendarCheck size={23} />
            AgendaFácil
          </Link>

          <span className="text-sm text-[#575757]">
            © {new Date().getFullYear()} AgendaFácil
          </span>

        </div>

      </footer>

    </div>
  );
}
