// Backup em formato custom do PostgreSQL. Sem credenciais na linha de comando ou na saída.
import { spawn } from "node:child_process";
import { open, mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { once } from "node:events";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const directory = resolve(root, "backups");
await mkdir(directory, { recursive: true, mode: 0o700 });
const filename = resolve(
  directory,
  `agenda-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`,
);
const file = await open(filename, "wx", 0o600);
const child = spawn(
  "docker",
  [
    "compose",
    "--env-file",
    ".env.production",
    "-f",
    "compose.production.yml",
    "exec",
    "-T",
    "db",
    "sh",
    "-c",
    'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc',
  ],
  { cwd: root, stdio: ["ignore", file.fd, "pipe"], windowsHide: true },
);
let errorOutput = "";
child.stderr.on("data", (chunk) => {
  errorOutput += chunk.toString();
});
try {
  const [code] = await once(child, "close");
  if (code !== 0)
    throw new Error(
      "pg_dump falhou. Confira o serviço db e o ambiente local; o arquivo parcial deve ser descartado.",
    );
  await file.sync();
  if ((await stat(filename)).size < 100)
    throw new Error("O backup está vazio ou incompleto.");
  console.log(`Backup criado: ${filename}`);
} catch (error) {
  // Não imprimir stderr do Docker: erros de configuração podem conter valores de ambiente.
  void errorOutput;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await file.close();
}
