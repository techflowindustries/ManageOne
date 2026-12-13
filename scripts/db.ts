/**
 * Banco PostgreSQL local de desenvolvimento.
 *
 * Usa os binários oficiais do PostgreSQL 16 distribuídos pelo pacote
 * `embedded-postgres` (Windows/macOS/Linux) e os controla via `pg_ctl`,
 * para que o processo continue ativo depois que este comando termina.
 *
 * Nenhum serviço pago é necessário. Em produção use um PostgreSQL gerenciado
 * e apenas ajuste DATABASE_URL.
 *
 *   npm run db:start | db:stop | db:status
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import os from "node:os";

const ROOT = process.cwd();
// O initdb do PostgreSQL no Windows não lida com caminhos não-ASCII
// (ex.: C:\Users\...\Gestão360). Nesse caso os dados vão para um diretório ASCII.
const ASCII_SAFE = /^[\x20-\x7E]+$/.test(ROOT);
const DATA_BASE = ASCII_SAFE
  ? path.join(ROOT, ".data")
  : path.join(process.env.LOCALAPPDATA || os.homedir(), "Gestao360");
const DATA_DIR = path.join(DATA_BASE, "pg");
const LOG_FILE = path.join(DATA_BASE, "pg.log");
const PASSWORD_FILE = path.join(DATA_BASE, ".pgpass-init");
const PORT = 5433;
const USER = "postgres";
const PASSWORD = "g360local";
const DATABASE = "gestao360";

function binariesDir(): string {
  const platform = os.platform();
  const arch = os.arch();
  // Os pacotes usam "windows"/"darwin"/"linux" e "x64"/"arm64".
  const platformName =
    platform === "win32" ? "windows" : platform === "darwin" ? "darwin" : "linux";
  const archName = arch === "x64" || arch === "arm64" ? arch : "x64";
  const candidates = [
    `@embedded-postgres/${platformName}-${archName}`,
    `@embedded-postgres/${platformName}-${arch}`,
  ];
  let source = "";
  for (const pkg of candidates) {
    const dir = path.join(ROOT, "node_modules", pkg, "native");
    if (existsSync(dir)) {
      source = dir;
      break;
    }
  }
  if (!source) {
    console.error(
      `Binários do PostgreSQL não encontrados para ${platformName}-${archName}.\n` +
        `Instale com: npm install embedded-postgres\n` +
        `Alternativa: use um PostgreSQL já instalado e ajuste DATABASE_URL no .env.`,
    );
    process.exit(1);
  }

  // initdb não funciona a partir de caminhos com caracteres não-ASCII no
  // Windows (ex.: "Gestão360"): copiamos os binários para um caminho ASCII.
  if (!ASCII_SAFE) {
    const target = path.join(DATA_BASE, "pgbin");
    const marker = path.join(target, ".version");
    if (!existsSync(marker)) {
      console.log(`Copiando binários do PostgreSQL para ${target} (caminho sem acentos) ...`);
      mkdirSync(target, { recursive: true });
      cpSync(source, target, { recursive: true, force: true });
      writeFileSync(marker, "16", "utf8");
    }
    return path.join(target, "bin");
  }

  return path.join(source, "bin");
}

function bin(name: string): string {
  return path.join(binariesDir(), os.platform() === "win32" ? `${name}.exe` : name);
}

function readEnvValue(key: string): string | undefined {
  const envPath = path.join(ROOT, ".env");
  if (!existsSync(envPath)) return undefined;
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith(`${key}=`));
  if (!line) return undefined;
  return line.slice(line.indexOf("=") + 1).replace(/^["']|["']$/g, "").trim();
}

function isInitialised(): boolean {
  return existsSync(path.join(DATA_DIR, "PG_VERSION"));
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1200);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

function run(command: string, args: string[], opts: { inherit?: boolean } = {}) {
  const result = spawnSync(command, args, {
    cwd: DATA_BASE,
    env: { ...process.env, PGPASSWORD: PASSWORD },
    encoding: "utf8",
    stdio: opts.inherit ? "inherit" : "pipe",
  });
  return result;
}

async function initialise() {
  if (isInitialised()) return;
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  writeFileSync(PASSWORD_FILE, PASSWORD, { encoding: "utf8" });

  console.log("Inicializando cluster PostgreSQL em .data/pg ...");
  const result = run(bin("initdb"), [
    "-D",
    DATA_DIR,
    "-U",
    USER,
    "--pwfile",
    PASSWORD_FILE,
    "-A",
    "scram-sha-256",
    "-E",
    "UTF8",
    "--locale=C",
  ]);
  rmSync(PASSWORD_FILE, { force: true });

  if (result.status !== 0) {
    console.error(result.stdout || "", result.stderr || "");
    throw new Error("Falha ao inicializar o PostgreSQL local.");
  }
  console.log("Cluster criado.");
}

async function start() {
  await initialise();

  if (await portOpen(PORT)) {
    console.log(`PostgreSQL já está escutando em 127.0.0.1:${PORT}.`);
    return;
  }

  console.log(`Iniciando PostgreSQL na porta ${PORT} ...`);
  // Processo destacado: continua ativo depois que este script termina.
  const child = spawn(
    bin("postgres"),
    ["-D", DATA_DIR, "-p", String(PORT), "-c", "listen_addresses=127.0.0.1"],
    { cwd: DATA_BASE, detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();

  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    if (await portOpen(PORT)) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!ready) {
    console.error(`Veja o log em ${LOG_FILE}.`);
    throw new Error("Falha ao iniciar o PostgreSQL local.");
  }

  console.log(`PostgreSQL pronto: postgresql://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DATABASE}`);
}

async function stop() {
  if (!(await portOpen(PORT))) {
    console.log("PostgreSQL local não está em execução.");
    return;
  }
  const result = run(bin("pg_ctl"), ["-D", DATA_DIR, "-m", "fast", "-w", "stop"]);
  if (result.status !== 0) {
    console.error(result.stdout || "", result.stderr || "");
    throw new Error("Falha ao parar o PostgreSQL local.");
  }
  console.log("PostgreSQL local parado (dados preservados).");
}

async function status() {
  const running = await portOpen(PORT);
  const url = readEnvValue("DATABASE_URL") || `postgresql://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${DATABASE}`;
  console.log(`Cluster inicializado: ${isInitialised() ? "sim" : "não"}`);
  console.log(`Porta ${PORT}: ${running ? "em execução" : "parada"}`);
  console.log(`DATABASE_URL (.env): ${url.replace(/:\/\/([^:]+):[^@]+@/, "://$1:****@")}`);
}

const command = process.argv[2] || "status";

const actions: Record<string, () => Promise<void> | void> = { start, stop, status };

if (!actions[command]) {
  console.error("Uso: tsx scripts/db.ts [start|stop|status]");
  process.exit(1);
}

Promise.resolve(actions[command]!()).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
