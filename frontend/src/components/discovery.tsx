"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Star, BadgeCheck, Search } from "lucide-react";
import { api } from "@/lib/api";
import type { Category, Provider, Review } from "@/lib/types";
import {
  Action,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Pagination,
  PublicHeader,
} from "./ui";

export function ProviderCard({
  provider,
  removeFavorite = false,
}: {
  provider: Provider;
  removeFavorite?: boolean;
}) {
  return (
    <article className="provider-card">
      <div className="row-actions">
        {provider.photoUrl ? (
          <Image
            className="avatar"
            src={provider.photoUrl}
            width={66}
            height={66}
            unoptimized
            alt=""
          />
        ) : (
          <span className="avatar">{provider.displayName.charAt(0)}</span>
        )}
        {provider.verified && (
          <span className="inline-meta">
            <BadgeCheck size={18} color="#115e59" />
            Verificado
          </span>
        )}
      </div>
      <div>
        <h2>
          <Link href={`/profissionais/${provider.slug}`}>
            {provider.displayName}
          </Link>
        </h2>
        <p>{provider.headline || provider.category}</p>
      </div>
      <div className="inline-meta">
        <MapPin size={15} />
        {[provider.city, provider.state].filter(Boolean).join(", ") ||
          "Localização não informada"}
      </div>
      <div className="inline-meta">
        <Star size={16} />
        {provider.ratingCount
          ? `${Number(provider.ratingAvg).toFixed(1)} · ${provider.ratingCount} avaliações`
          : "Ainda sem avaliações"}
      </div>
      <Badge status={provider.availability} />
      <Link href={`/profissionais/${provider.slug}`} className="btn secondary">
        Conhecer profissional
      </Link>
      {removeFavorite && (
        <Action path={`/me/favorites/${provider.id}`} method="DELETE">
          Remover dos favoritos
        </Action>
      )}
    </article>
  );
}

export function SearchPage() {
  const params = useSearchParams();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const filters = new URLSearchParams(params.toString());
  filters.set("page", String(page));
  filters.set("pageSize", "12");
  const q = useQuery({
    queryKey: ["search", filters.toString()],
    queryFn: ({ signal }) =>
      api<Provider[]>(`/search/providers?${filters}`, { signal }),
  });
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => api<Category[]>("/categories"),
  });
  const activeCategory = categories.data?.data.find(
    (c) =>
      c.slug === params.get("category") ||
      c.subcategories?.some((s) => s.slug === params.get("category")),
  );
  return (
    <>
      <PublicHeader />
      <main className="public-content">
        <PageTitle
          eyebrow="BOAS CONEXÕES COMEÇAM AQUI"
          title="Encontre o profissional certo"
          description="Explore especialidades e peça um orçamento para o que você precisa."
        />
        <form
          className="filters"
          key={params.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const query = new URLSearchParams();
            for (const [key, value] of new FormData(e.currentTarget))
              if (value) query.set(key, String(value));
            setPage(1);
            router.push(`/buscar?${query}`);
          }}
        >
          <Field label="O que você procura">
            <input
              name="q"
              maxLength={100}
              defaultValue={params.get("q") ?? ""}
              placeholder="Serviço ou profissional"
            />
          </Field>
          <Field label="Categoria ou especialidade">
            <select
              name="category"
              key={categories.data ? params.toString() : "loading"}
              defaultValue={params.get("category") ?? ""}
            >
              <option value="">Todas as categorias</option>
              {categories.data?.data.map((c) => (
                <optgroup key={c.id} label={c.name}>
                  <option value={c.slug}>{c.name} — geral</option>
                  {c.subcategories?.map((s) => (
                    <option key={s.id} value={s.slug}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field label="Cidade">
            <input
              name="city"
              defaultValue={params.get("city") ?? ""}
              maxLength={100}
              placeholder="Sua cidade"
            />
          </Field>
          <Field label="UF">
            <input
              name="state"
              defaultValue={params.get("state") ?? ""}
              maxLength={2}
              pattern="[A-Za-z]{2}"
              placeholder="SP"
              style={{ textTransform: "uppercase" }}
            />
          </Field>
          <Field label="Atendimento">
            <select name="modality" defaultValue={params.get("modality") ?? ""}>
              <option value="">Todas as modalidades</option>
              <option value="home">Em domicílio</option>
              <option value="presential">No local do profissional</option>
              <option value="remote">On-line</option>
            </select>
          </Field>
          <Field label="Ordenar por">
            <select
              name="sort"
              defaultValue={params.get("sort") ?? "relevance"}
            >
              <option value="relevance">Relevância</option>
              <option value="rating">Melhor avaliação</option>
            </select>
          </Field>
          <button className="btn">
            <Search size={17} />
            Buscar
          </button>
          <Link className="text-link" href="/buscar" onClick={() => setPage(1)}>
            Limpar
          </Link>
        </form>
        {categories.error && (
          <ErrorNotice
            error={categories.error}
            retry={() => categories.refetch()}
          />
        )}
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorNotice error={q.error} retry={() => q.refetch()} />
        ) : (
          <>
            <div className="section-head">
              <p className="muted">
                {q.data.meta?.total ?? q.data.data.length} profissionais
                encontrados{activeCategory ? ` em ${activeCategory.name}` : ""}
              </p>
              <Link
                href={`/painel/solicitacoes/nova${activeCategory ? `?categoryId=${activeCategory.id}` : ""}`}
                className="text-link"
              >
                Descrever meu serviço
              </Link>
            </div>
            {q.data.data.length ? (
              <div className="provider-grid">
                {q.data.data.map((p) => (
                  <ProviderCard key={p.id} provider={p} />
                ))}
              </div>
            ) : (
              <Empty title="Nenhum profissional com esses filtros">
                <p>
                  Experimente outra cidade ou especialidade. Você também pode
                  publicar uma solicitação para receber propostas.
                </p>
                <Link className="btn" href="/painel/solicitacoes/nova">
                  Solicitar um serviço
                </Link>
              </Empty>
            )}
            <Pagination meta={q.data.meta} page={page} onChange={setPage} />
          </>
        )}
      </main>
    </>
  );
}

export function Reviews({
  providerId,
  allowReply = false,
}: {
  providerId: number;
  allowReply?: boolean;
}) {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["reviews", providerId, page],
    queryFn: () =>
      api<Review[]>(`/providers/${providerId}/reviews?page=${page}`),
  });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} />;
  return (
    <>
      {!q.data.data.length && (
        <Empty title="Ainda sem avaliações">
          <p>As avaliações são publicadas após a conclusão dos serviços.</p>
        </Empty>
      )}
      {q.data.data.map((r) => (
        <ReviewItem key={r.id} review={r} allowReply={allowReply} />
      ))}
      <Pagination meta={q.data.meta} page={page} onChange={setPage} />
    </>
  );
}

function ReviewItem({
  review: r,
  allowReply,
}: {
  review: Review;
  allowReply: boolean;
}) {
  const [reply, setReply] = useState("");
  return (
    <article className="review">
      <div className="row-actions">
        <strong>{r.author ?? r.customerName ?? "Cliente"}</strong>
        <span className="inline-meta">
          <Star size={16} />
          {r.rating}/5
        </span>
      </div>
      <p className="prose">{r.comment}</p>
      {r.reply && <p className="notice">Resposta do profissional: {r.reply}</p>}
      {allowReply && !r.reply && (
        <div className="row-actions">
          <Field label="Sua resposta">
            <input
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              minLength={2}
              maxLength={2000}
            />
          </Field>
          {reply.trim().length >= 2 && (
            <Action path={`/reviews/${r.id}/reply`} body={{ reply }}>
              Publicar resposta
            </Action>
          )}
        </div>
      )}
    </article>
  );
}

export function PublicProfile({ slug }: { slug: string }) {
  const q = useQuery({
    queryKey: ["public-provider", slug],
    queryFn: () => api<Provider>(`/providers/${encodeURIComponent(slug)}`),
  });
  if (q.isPending)
    return (
      <>
        <PublicHeader />
        <Loading />
      </>
    );
  if (q.error)
    return (
      <>
        <PublicHeader />
        <main className="public-content">
          <ErrorNotice error={q.error} />
          <Link href="/buscar" className="text-link">
            Voltar para a busca
          </Link>
        </main>
      </>
    );
  const p = q.data.data;
  return (
    <>
      <PublicHeader />
      <main className="public-content">
        <Link className="text-link" href="/buscar">
          Explorar profissionais
        </Link>
        {p.coverUrl && (
          <Image
            src={p.coverUrl}
            width={1200}
            height={260}
            unoptimized
            alt="Capa do perfil"
            style={{
              width: "100%",
              height: 240,
              objectFit: "cover",
              borderRadius: 14,
              marginTop: 24,
            }}
          />
        )}
        <section className="profile-hero">
          <div className="profile-identity">
            {p.photoUrl ? (
              <Image
                src={p.photoUrl}
                width={90}
                height={90}
                unoptimized
                className="avatar"
                alt=""
              />
            ) : (
              <span className="avatar">{p.displayName.charAt(0)}</span>
            )}
            <div>
              <p className="eyebrow">
                {p.kind === "company" ? "EMPRESA" : "PROFISSIONAL AUTÔNOMO"}
              </p>
              <h1>{p.displayName}</h1>
              <p>{p.headline}</p>
              <div className="inline-meta">
                <MapPin size={16} />
                {p.city}, {p.state}
                {p.verified && (
                  <>
                    <BadgeCheck size={17} color="#115e59" />
                    Verificado
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="row-actions">
            <Action path={`/me/favorites/${p.id}`} method="PUT">
              Salvar favorito
            </Action>
            <Link
              className="btn"
              href={`/painel/solicitacoes/nova${p.categoryId ? `?categoryId=${p.categoryId}` : ""}`}
            >
              Solicitar orçamento
            </Link>
          </div>
        </section>
        <div className="profile-columns">
          <div>
            <section className="panel">
              <h2>Sobre</h2>
              <p className="prose">
                {p.bio ||
                  "Este profissional ainda não adicionou uma apresentação."}
              </p>
              {!!p.specialties.length && (
                <p className="muted">
                  Especialidades: {p.specialties.join(" · ")}
                </p>
              )}
            </section>
            <section className="panel">
              <h2>Serviços oferecidos</h2>
              {p.services?.length ? (
                p.services.map((s) => (
                  <div className="list-row" key={s.id}>
                    <div>
                      <h3>{s.name}</h3>
                      <p>{s.description}</p>
                      <p>Atendimento sob orçamento</p>
                    </div>
                    <Link
                      className="text-link"
                      href={`/painel/solicitacoes/nova?categoryId=${s.categoryId ?? p.categoryId ?? ""}&title=${encodeURIComponent(s.name)}`}
                    >
                      Pedir orçamento
                    </Link>
                  </div>
                ))
              ) : (
                <Empty title="Nenhum serviço disponível" />
              )}
            </section>
            <section className="panel">
              <h2>Portfólio</h2>
              {p.portfolio?.length ? (
                <div className="portfolio-grid">
                  {p.portfolio.map((i) => (
                    <figure key={i.id}>
                      <Image
                        src={i.url}
                        width={500}
                        height={320}
                        unoptimized
                        alt={i.title}
                      />
                      <figcaption>
                        <strong>{i.title}</strong>
                        <p>{i.description}</p>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <Empty title="Portfólio em construção" />
              )}
            </section>
            <section className="panel">
              <h2>Avaliações de clientes</h2>
              <Reviews providerId={p.id} />
            </section>
          </div>
          <aside>
            <div className="panel">
              <h2>Conheça o profissional</h2>
              <div className="inline-meta">
                <Star size={17} />
                {p.ratingCount
                  ? `${p.ratingAvg.toFixed(1)} · ${p.ratingCount} avaliações`
                  : "Ainda sem avaliações"}
              </div>
              <p>{p.completedCount} serviços concluídos</p>
              <Badge status={p.availability} />
              {!!p.experienceYears && (
                <p>{p.experienceYears} anos de experiência</p>
              )}
              {p.phone && <p>Contato público: {p.phone}</p>}
            </div>
            <div className="panel">
              <h2>Onde atende</h2>
              {p.areas?.length ? (
                p.areas.map((a, i) => (
                  <p key={i}>
                    {a.city}, {a.state}
                    {a.region ? ` · ${a.region}` : ""}
                  </p>
                ))
              ) : (
                <p>
                  {p.city}, {p.state}
                </p>
              )}
              <p className="muted text-sm">
                Sua solicitação é compartilhada com profissionais compatíveis.
                Você compara as propostas e escolhe quem contratar.
              </p>
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}
