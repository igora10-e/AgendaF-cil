/** Normaliza texto para busca: minúsculas, sem acentos, espaços compactados. */
export const fold = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();

/** Escapa curingas de LIKE/ILIKE. */
export const escapeLike = (value) => String(value).replace(/[\\%_]/g, (c) => `\\${c}`);

export const slugify = (value) =>
  fold(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
