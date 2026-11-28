/**
 * Camada de armazenamento de arquivos.
 * Interface: put(key, buffer, {mime}) / get(key) -> Buffer|null / delete(key) / exists(key).
 * Driver atual: disco local (config.storageDir). Para produção com objetos (S3/GCS/R2),
 * implemente a mesma interface (ex.: createS3Storage) e injete em ctx.storage; as chaves
 * (`ab/cd/<uuid>.<ext>`) já são compatíveis com chaves de objeto.
 * Segurança: a chave NUNCA vem do cliente; é validada por regex rígida e o caminho final
 * é conferido para permanecer dentro da raiz (anti path traversal).
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

const KEY = /^[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|pdf)$/;

export const keyFor = (uuid, ext) => `${uuid.slice(0, 2)}/${uuid.slice(2, 4)}/${uuid}.${ext}`;

export function createLocalStorage(root) {
  const base = resolve(root);
  const path = (key) => {
    if (typeof key !== 'string' || !KEY.test(key)) throw new Error('Chave de armazenamento inválida.');
    const full = resolve(base, key);
    if (!full.startsWith(base + sep)) throw new Error('Caminho fora da raiz de armazenamento.');
    return full;
  };
  return {
    async put(key, buffer) {
      const full = path(key);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, buffer, { flag: 'wx', mode: 0o640 }); // wx: nunca sobrescreve
    },
    async get(key) {
      try {
        return await readFile(path(key));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
    async exists(key) {
      try {
        await stat(path(key));
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createStorage(config) {
  return createLocalStorage(config.storageDir);
}
