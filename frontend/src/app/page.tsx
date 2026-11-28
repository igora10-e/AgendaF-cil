import HomeClient, { type Category } from "./home-client";

export default async function Home() {
  let categories: Category[] = [];
  let categoriesError = false;

  try {
    const baseUrl =
      process.env.API_BASE_URL ?? "http://127.0.0.1:8001";

    const response = await fetch(
      `${baseUrl}/api/v1/categories`,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!response.ok) {
      throw new Error("Erro ao carregar categorias");
    }

    const result = await response.json();

    if (!Array.isArray(result.data)) {
      throw new Error("Resposta inválida");
    }

    categories = result.data;
  } catch {
    categoriesError = true;
  }

  return (
    <HomeClient
      categories={categories}
      categoriesError={categoriesError}
    />
  );
}
