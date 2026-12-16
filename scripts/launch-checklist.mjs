#!/usr/bin/env node
/**
 * Checklist automatizado de lançamento — ManageOne.
 *
 * Uso:
 *   node scripts/launch-checklist.mjs
 *   node scripts/launch-checklist.mjs --env-file .env.local --online
 *   node scripts/launch-checklist.mjs --tests --build
 *   node scripts/launch-checklist.mjs --json
 *
 * Opções:
 *   --env-file <arquivo>  carrega KEY=VALUE de um arquivo (pode repetir).
 *                         Nunca sobrescreve variáveis já definidas no ambiente.
 *   --online              executa checagens HTTP em APP_URL (health, webhook sem
 *                         assinatura e cron sem credencial). NUNCA chama o cron
 *                         com o segredo real nem envia cobrança/e-mail.
 *   --no-db               pula a verificação de banco/migrações.
 *   --tests               executa vitest, typecheck e lint.
 *   --build               executa `npm run build`.
 *   --strict              também considera falha qualquer item obrigatório que
 *                         esteja apenas PRESENTE (não validado).
 *   --json                imprime somente JSON.
 *   --help                mostra esta ajuda.
 *
 * Estados:
 *   AUSENTE  — não configurado / não encontrado.
 *   PRESENTE  — existe, mas não foi possível validar (ou formato inválido).
 *   VALIDADO  — verificado com sucesso pelo que o script consegue checar.
 *   FALHA     — verificação executada e reprovada.
 *   PULADO    — verificação opcional não executada nesta chamada.
 *
 * Segurança: o script nunca imprime valores de variáveis, URLs de banco,
 * tokens ou senhas. Chaves são apenas nomeadas; detalhes usam apenas formato,
 * contagens e códigos de erro.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);

function hasFlag(name) {
  return argv.includes(`--${name}`);
}

function collectOption(name) {
  const values = [];
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === `--${name}` && argv[index + 1]) {
      values.push(argv[index + 1]);
      index += 1;
    } else if (item.startsWith(`--${name}=`)) {
      values.push(item.slice(name.length + 3));
    }
  }
  return values;
}

if (hasFlag("help")) {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const header = text.split("*/")[0].replace(/^#!.*\r?\n/, "").replace(/^\/\*\*?/, "").replace(/^\s*\* ?/gm, "");
  console.log(header.trim());
  process.exit(0);
}

const ONLINE = hasFlag("online");
const JSON_OUTPUT = hasFlag("json");
const STRICT = hasFlag("strict");
const RUN_TESTS = hasFlag("tests");
const RUN_BUILD = hasFlag("build");
const CHECK_DB = !hasFlag("no-db");

function loadEnvFile(file) {
  const content = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = value;
    }
  }
}

const envWarnings = [];
for (const file of collectOption("env-file")) {
  const resolved = path.resolve(ROOT, file);
  if (!existsSync(resolved)) {
    envWarnings.push(`arquivo de ambiente não encontrado: ${file}`);
    continue;
  }
  try {
    loadEnvFile(resolved);
  } catch {
    envWarnings.push(`não foi possível ler o arquivo de ambiente: ${file}`);
  }
}

const results = [];

function add(area, id, label, status, detail, required = true) {
  results.push({ area, id, label, status, detail, required });
}

function envValue(name) {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

function checkEnv(name, label, options = {}) {
  const { required = true, description = "", validate } = options;
  const value = envValue(name);
  if (!value) {
    add("env", name, description || label || name, "AUSENTE", "variável não definida", required);
    return "";
  }
  if (!validate) {
    add("env", name, description || label || name, "PRESENTE", "definida; validação externa necessária", required);
    return value;
  }
  const verdict = validate(value);
  add(
    "env",
    name,
    description || label || name,
    verdict.ok ? "VALIDADO" : "PRESENTE",
    verdict.detail,
    required,
  );
  return value;
}

function isHttpUrl(value, requireHttps) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, detail: "não é uma URL http(s) válida" };
    }
    if (requireHttps && url.protocol !== "https:") {
      return { ok: false, detail: "URL sem HTTPS" };
    }
    return { ok: true, url };
  } catch {
    return { ok: false, detail: "URL inválida" };
  }
}

function validateAppUrl(value) {
  const parsed = isHttpUrl(value, false);
  if (!parsed.ok) return { ok: false, detail: parsed.detail };
  if (parsed.url.protocol === "https:") return { ok: true, detail: "URL https válida (valor oculto)" };
  const host = parsed.url.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
    return { ok: false, detail: "URL local (http); não serve para produção" };
  }
  return { ok: false, detail: "URL http (sem HTTPS)" };
}

function validateBaseUrl(value) {
  const parsed = isHttpUrl(value, false);
  if (!parsed.ok) return { ok: false, detail: parsed.detail };
  if (parsed.url.protocol !== "https:") return { ok: false, detail: "URL sem HTTPS" };
  return { ok: true, detail: "URL https válida (valor oculto)" };
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !value.includes("[") && !value.includes("]");
}

function validCnpjOrCpf(value) {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 14) {
    const calc = (length) => {
      let weight = length - 7;
      let sum = 0;
      for (let index = 0; index < length; index += 1) {
        sum += Number(digits[index]) * weight;
        weight -= 1;
        if (weight === 1) weight = 9;
      }
      const rest = sum % 11;
      return rest < 2 ? 0 : 11 - rest;
    };
    const valid = calc(12) === Number(digits[12]) && calc(13) === Number(digits[13]) && !/^(\d)\1+$/.test(digits);
    return valid
      ? { ok: true, detail: "CNPJ com 14 dígitos e dígitos verificadores válidos" }
      : { ok: false, detail: "14 dígitos, porém dígitos verificadores inválidos" };
  }
  if (digits.length === 11) {
    const calc = (length) => {
      let sum = 0;
      for (let index = 0; index < length; index += 1) {
        sum += Number(digits[index]) * (length + 1 - index);
      }
      const rest = (sum * 10) % 11;
      return rest === 10 ? 0 : rest;
    };
    const valid = calc(9) === Number(digits[9]) && calc(10) === Number(digits[10]) && !/^(\d)\1+$/.test(digits);
    return valid
      ? { ok: true, detail: "CPF com 11 dígitos e dígitos verificadores válidos" }
      : { ok: false, detail: "11 dígitos, porém dígitos verificadores inválidos" };
  }
  return { ok: false, detail: "formato não reconhecido (esperado CNPJ com 14 ou CPF com 11 dígitos)" };
}

function safeFetch(url, init = {}) {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(8_000),
    headers: { "user-agent": "manageone-launch-checklist", ...(init.headers || {}) },
  });
}

function safeError(error) {
  if (!error || typeof error !== "object") return "erro";
  const code = typeof error.code === "string" ? error.code : "";
  const name = typeof error.name === "string" ? error.name : "";
  return [name, code].filter(Boolean).join("/") || "erro";
}

function runNpmScript(scriptArgs, timeoutMs) {
  // Apenas argumentos fixos definidos neste arquivo (nunca entrada do usuário).
  // Uma única string evita o aviso DEP0190 do Node (args + shell: true).
  const command = ["npm", ...scriptArgs].join(" ");
  return spawnSync(command, {
    cwd: ROOT,
    encoding: "utf8",
    shell: true,
    timeout: timeoutMs,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function lastMeaningfulLine(output) {
  const lines = String(output || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 160) : "";
}

// ───────────────────────── 1. Variáveis de ambiente ─────────────────────────
checkEnv("DATABASE_URL", "DATABASE_URL", {
  description: "Banco de dados",
  validate: (value) => {
    if (!/^postgres(ql)?:\/\//.test(value)) return { ok: false, detail: "não parece uma URL PostgreSQL" };
    try {
      const url = new URL(value);
      if (!url.hostname || !url.pathname || url.pathname === "/") {
        return { ok: false, detail: "URL PostgreSQL incompleta (host/banco)" };
      }
      return { ok: true, detail: "formato PostgreSQL reconhecido (valor oculto)" };
    } catch {
      return { ok: false, detail: "URL PostgreSQL inválida" };
    }
  },
});
checkEnv("APP_URL", "APP_URL", { description: "URL pública da aplicação", validate: validateAppUrl });

const cronSecretValid = (() => {
  const value = envValue("CRON_SECRET");
  if (value.length >= 24) return true;
  return false;
})();
checkEnv("CRON_SECRET", "CRON_SECRET", {
  description: "Segredo do cron",
  validate: (value) =>
    value.length >= 24
      ? { ok: true, detail: `definida (${value.length} caracteres)` }
      : { ok: false, detail: "definida, porém curta (<24 caracteres)" },
});

checkEnv("MERCADOPAGO_ENV", "MERCADOPAGO_ENV", {
  description: "Ambiente Mercado Pago",
  validate: (value) =>
    value === "test" || value === "production"
      ? { ok: true, detail: `valor reconhecido: ${value}` }
      : { ok: false, detail: "valor inválido (esperado test ou production)" },
});
checkEnv("MERCADOPAGO_ACCESS_TOKEN", "MERCADOPAGO_ACCESS_TOKEN", {
  description: "Token Mercado Pago",
});
checkEnv("MERCADOPAGO_PUBLIC_KEY", "MERCADOPAGO_PUBLIC_KEY", {
  description: "Public key Mercado Pago",
});
checkEnv("MERCADOPAGO_WEBHOOK_SECRET", "MERCADOPAGO_WEBHOOK_SECRET", {
  description: "Segredo do webhook Mercado Pago",
});
for (const flagName of ["MERCADOPAGO_PIX_ORDERS_ENABLED", "MERCADOPAGO_CARD_RECURRING_ENABLED"]) {
  checkEnv(flagName, flagName, {
    description: `Flag ${flagName}`,
    required: false,
    validate: (value) =>
      value === "true" || value === "false"
        ? { ok: true, detail: `valor booleano válido: ${value}` }
        : { ok: false, detail: "valor inválido (esperado true ou false)" },
  });
}

checkEnv("AI_BASE_URL", "AI_BASE_URL", { description: "URL do provedor de IA", validate: validateBaseUrl });
checkEnv("AI_API_KEY", "AI_API_KEY", { description: "Chave do provedor de IA" });
checkEnv("AI_MODEL", "AI_MODEL", { description: "Modelo de IA" });

checkEnv("SUPPORT_EMAIL", "SUPPORT_EMAIL", {
  description: "E-mail de suporte",
  validate: (value) =>
    validEmail(value) ? { ok: true, detail: "e-mail com formato válido (valor oculto)" } : { ok: false, detail: "formato de e-mail inválido" },
});
checkEnv("SUPPORT_WHATSAPP", "SUPPORT_WHATSAPP", {
  description: "WhatsApp de suporte",
  required: false,
  validate: (value) => {
    const digits = value.replace(/\D/g, "");
    return digits.length >= 10 ? { ok: true, detail: "formato reconhecido (valor oculto)" } : { ok: false, detail: "formato não reconhecido" };
  },
});

// ───────────────────────── 2. E-mail / recuperação de senha ─────────────────────────
const gmailVars = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REDIRECT_URI", "GMAIL_TOKEN_ENCRYPTION_KEY"];
const smtpVars = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"];

let gmailValid = false;
{
  const present = gmailVars.filter((name) => envValue(name));
  const missing = gmailVars.filter((name) => !envValue(name));
  if (present.length === 0) {
    add("email", "email.gmail", "Gmail da plataforma", "AUSENTE", "nenhuma variável GMAIL_* definida", false);
  } else if (missing.length > 0) {
    add("email", "email.gmail", "Gmail da plataforma", "AUSENTE", `faltam: ${missing.join(", ")}`, false);
  } else {
    const redirect = isHttpUrl(envValue("GMAIL_REDIRECT_URI"), true);
    const redirectOk = redirect.ok && redirect.url.pathname.replace(/\/$/, "").endsWith("/api/admin/gmail/callback");
    const keyBytes = Buffer.from(envValue("GMAIL_TOKEN_ENCRYPTION_KEY"), "base64").length;
    const keyOk = keyBytes === 32;
    gmailValid = redirectOk && keyOk;
    add(
      "email",
      "email.gmail",
      "Gmail da plataforma",
      gmailValid ? "VALIDADO" : "PRESENTE",
      gmailValid
        ? "4 variáveis presentes; redirect URI https e chave de 32 bytes com formato válido"
        : `variáveis presentes; ${!redirectOk ? "redirect URI inválido (esperado https://<domínio>/api/admin/gmail/callback)" : "chave não tem 32 bytes em Base64"}`,
      false,
    );
  }
}

let smtpValid = false;
{
  const present = smtpVars.filter((name) => envValue(name));
  const missing = smtpVars.filter((name) => !envValue(name));
  if (present.length === 0) {
    add("email", "email.smtp", "SMTP (alternativa)", "AUSENTE", "nenhuma variável SMTP_* definida", false);
  } else if (missing.length > 0) {
    add("email", "email.smtp", "SMTP (alternativa)", "AUSENTE", `faltam: ${missing.join(", ")}`, false);
  } else {
    const port = Number(envValue("SMTP_PORT"));
    const portOk = Number.isInteger(port) && port >= 1 && port <= 65535;
    const fromOk = validEmail(envValue("SMTP_FROM").replace(/.*<([^>]+)>.*/, "$1"));
    smtpValid = portOk && fromOk;
    add(
      "email",
      "email.smtp",
      "SMTP (alternativa)",
      smtpValid ? "VALIDADO" : "PRESENTE",
      smtpValid ? "5 variáveis presentes; porta e remetente com formato válido" : "variáveis presentes; porta ou remetente com formato inválido",
      false,
    );
  }
}

if (gmailValid || smtpValid) {
  add(
    "email",
    "email.ready",
    "Provedor de e-mail transacional",
    "VALIDADO",
    "configuração completa (formato); envio real não é testado por este script",
    true,
  );
} else if (results.some((item) => item.area === "email" && item.status === "PRESENTE")) {
  add("email", "email.ready", "Provedor de e-mail transacional", "PRESENTE", "variáveis presentes, porém configuração não validada", true);
} else {
  add("email", "email.ready", "Provedor de e-mail transacional", "AUSENTE", "sem Gmail nem SMTP; 'Esqueci minha senha' não envia e-mail", true);
}

// ───────────────────────── 3. Documentos legais ─────────────────────────
checkEnv("LEGAL_COMPANY_NAME", "LEGAL_COMPANY_NAME", {
  description: "Razão social / nome (legal)",
  validate: (value) =>
    value.length >= 2 && !value.includes("[PREENCHER]") && value.toUpperCase() !== "PREENCHER"
      ? { ok: true, detail: "preenchida (valor oculto)" }
      : { ok: false, detail: "vazia ou com marcador [PREENCHER]" },
});
checkEnv("LEGAL_CNPJ", "LEGAL_CNPJ", {
  description: "CNPJ ou CPF (legal)",
  validate: (value) =>
    value.includes("[PREENCHER]")
      ? { ok: false, detail: "contém marcador [PREENCHER]" }
      : validCnpjOrCpf(value),
});
checkEnv("LEGAL_ADDRESS", "LEGAL_ADDRESS", {
  description: "Endereço (legal)",
  validate: (value) =>
    value.length >= 5 && !value.includes("[PREENCHER]")
      ? { ok: true, detail: "preenchido (valor oculto)" }
      : { ok: false, detail: "vazio, curto ou com marcador [PREENCHER]" },
});
for (const optionalLegal of ["LEGAL_DPO_NAME", "LEGAL_DPO_EMAIL", "LEGAL_CONTACT_EMAIL"]) {
  const value = envValue(optionalLegal);
  if (!value) {
    add("legal", optionalLegal, optionalLegal, "AUSENTE", "não definida; o código usa o valor padrão", false);
  } else {
    const ok = optionalLegal === "LEGAL_DPO_NAME" ? value.length >= 2 : validEmail(value);
    add("legal", optionalLegal, optionalLegal, ok ? "VALIDADO" : "PRESENTE", ok ? "formato válido (valor oculto)" : "formato inválido", false);
  }
}
{
  const pages = [
    "src/app/(legal)/termos/page.tsx",
    "src/app/(legal)/privacidade/page.tsx",
    "src/app/(legal)/cancelamento/page.tsx",
    "src/app/(legal)/dados/page.tsx",
  ];
  const missing = pages.filter((file) => !existsSync(path.join(ROOT, file)));
  add(
    "legal",
    "legal.pages",
    "Páginas legais (termos, privacidade, cancelamento, dados)",
    missing.length === 0 ? "VALIDADO" : "FALHA",
    missing.length === 0 ? "4 páginas presentes" : `faltam: ${missing.join(", ")}`,
    true,
  );
}

// ───────────────────────── 4. Banco de dados e migrações ─────────────────────────
async function checkDatabase() {
  const url = envValue("DATABASE_URL");
  if (!url) {
    add("db", "db.connection", "Banco acessível", "AUSENTE", "DATABASE_URL ausente; verificação não executada", true);
    add("db", "db.migrations", "Migrações aplicadas", "AUSENTE", "DATABASE_URL ausente", true);
    return;
  }
  let PrismaClient;
  try {
    ({ PrismaClient } = await import("@prisma/client"));
  } catch (error) {
    add("db", "db.connection", "Banco acessível", "FALHA", `cliente Prisma indisponível (${safeError(error)})`, true);
    return;
  }
  const client = new PrismaClient({ datasourceUrl: url, log: [] });
  try {
    await client.$queryRaw`SELECT 1`;
    add("db", "db.connection", "Banco acessível", "VALIDADO", "conexão e SELECT 1 bem-sucedidos (URL oculta)", true);

    const migrations = await client.$queryRaw`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied,
        count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS pending,
        count(*) FILTER (WHERE rolled_back_at IS NOT NULL)::int AS rolled_back
      FROM "_prisma_migrations"
    `;
    const m = migrations[0] || { total: 0, applied: 0, pending: 0, rolled_back: 0 };
    const migrationsOk = m.total > 0 && m.pending === 0;
    add(
      "db",
      "db.migrations",
      "Migrações aplicadas",
      migrationsOk ? "VALIDADO" : "FALHA",
      `${m.applied} aplicadas, ${m.pending} pendente(s), ${m.rolled_back} revertida(s) de ${m.total} registro(s)`,
      true,
    );

    const tables = await client.$queryRaw`
      SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'
    `;
    const constraints = await client.$queryRaw`
      SELECT
        count(*) FILTER (WHERE contype = 'f')::int AS fks,
        count(*) FILTER (WHERE contype = 'f' AND NOT convalidated)::int AS not_validated
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    `;
    const c = constraints[0] || { fks: 0, not_validated: 0 };
    add(
      "db",
      "db.integrity",
      "Integridade do schema (tabelas/FKs)",
      c.not_validated > 0 ? "FALHA" : "VALIDADO",
      `${tables[0]?.n ?? 0} tabelas públicas; ${c.fks} FKs; ${c.not_validated} não validadas`,
      true,
    );
  } catch (error) {
    add("db", "db.connection", "Banco acessível", "FALHA", `falha de conexão/consulta (${safeError(error)})`, true);
    add("db", "db.migrations", "Migrações aplicadas", "FALHA", "não verificável sem conexão", true);
  } finally {
    await client.$disconnect().catch(() => {});
  }
}

// ───────────────────────── 5–7. Webhook, cron e health ─────────────────────────
const baseUrl = (() => {
  const value = envValue("APP_URL");
  const parsed = isHttpUrl(value, false);
  return parsed.ok ? value.replace(/\/$/, "") : "";
})();

async function checkWebhook() {
  const routePath = path.join(ROOT, "src/app/api/webhooks/mercadopago/route.ts");
  const hasRoute = existsSync(routePath);
  const secret = envValue("MERCADOPAGO_WEBHOOK_SECRET");
  if (!secret) {
    add("webhook", "webhook.config", "Webhook Mercado Pago", "AUSENTE", "MERCADOPAGO_WEBHOOK_SECRET ausente", true);
    return;
  }
  if (!hasRoute) {
    add("webhook", "webhook.config", "Webhook Mercado Pago", "FALHA", "rota src/app/api/webhooks/mercadopago/route.ts ausente", true);
    return;
  }
  if (!ONLINE) {
    add("webhook", "webhook.config", "Webhook Mercado Pago", "PRESENTE", "segredo e rota presentes; validação HTTP não executada (use --online)", true);
    return;
  }
  if (!baseUrl) {
    add("webhook", "webhook.config", "Webhook Mercado Pago", "PRESENTE", "segredo e rota presentes; APP_URL inválida impede a validação HTTP", true);
    return;
  }
  try {
    const getResponse = await safeFetch(`${baseUrl}/api/webhooks/mercadopago`);
    const getBody = await getResponse.json().catch(() => ({}));
    const postResponse = await safeFetch(`${baseUrl}/api/webhooks/mercadopago`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const rejected = postResponse.status === 400 || postResponse.status === 401 || postResponse.status === 403;
    const ok = getResponse.ok && getBody?.ok === true && rejected;
    add(
      "webhook",
      "webhook.config",
      "Webhook Mercado Pago",
      ok ? "VALIDADO" : "FALHA",
      ok
        ? "GET disponível; POST sem assinatura rejeitado (esperado)"
        : "resposta diferente do esperado (GET deve ser 200 {ok:true} e POST sem assinatura deve ser rejeitado)",
      true,
    );
  } catch (error) {
    add("webhook", "webhook.config", "Webhook Mercado Pago", "FALHA", `falha HTTP (${safeError(error)})`, true);
  }
}

async function checkCron() {
  const routePath = path.join(ROOT, "src/app/api/cron/payments/route.ts");
  const hasRoute = existsSync(routePath);
  let hasSchedule = false;
  let schedule = "";
  try {
    const vercel = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    const entry = Array.isArray(vercel.crons) ? vercel.crons.find((item) => item.path === "/api/cron/payments") : null;
    hasSchedule = Boolean(entry?.schedule);
    schedule = entry?.schedule || "";
  } catch {
    hasSchedule = false;
  }
  if (!hasRoute) {
    add("cron", "cron.config", "Cron de conciliação", "FALHA", "rota src/app/api/cron/payments/route.ts ausente", true);
    return;
  }
  if (!cronSecretValid) {
    add("cron", "cron.config", "Cron de conciliação", "AUSENTE", "CRON_SECRET ausente ou curto (<24 caracteres)", true);
    return;
  }
  if (!hasSchedule) {
    add("cron", "cron.config", "Cron de conciliação", "FALHA", "vercel.json sem agendamento para /api/cron/payments", true);
    return;
  }
  if (!ONLINE) {
    add("cron", "cron.config", "Cron de conciliação", "PRESENTE", `rota, segredo e agendamento presentes (${schedule}); validação HTTP não executada (use --online)`, true);
    return;
  }
  if (!baseUrl) {
    add("cron", "cron.config", "Cron de conciliação", "PRESENTE", "configuração local ok; APP_URL inválida impede a validação HTTP", true);
    return;
  }
  try {
    const anonymousResponse = await safeFetch(`${baseUrl}/api/cron/payments`);
    const probeResponse = await safeFetch(`${baseUrl}/api/cron/payments`, {
      headers: { authorization: "Bearer credencial-invalida-de-checklist" },
    });
    const anonymousRejected = anonymousResponse.status === 401;
    const probeRejected = probeResponse.status === 401;
    const ok = anonymousRejected && probeRejected;
    add(
      "cron",
      "cron.config",
      "Cron de conciliação",
      ok ? "VALIDADO" : "FALHA",
      ok
        ? "sem credencial e com Bearer inválido rejeitados (401, esperado)"
        : "resposta diferente do esperado (esperado 401 sem credencial e com Bearer inválido)",
      true,
    );
  } catch (error) {
    add("cron", "cron.config", "Cron de conciliação", "FALHA", `falha HTTP (${safeError(error)})`, true);
  }
}

async function checkHealth() {
  const routePath = path.join(ROOT, "src/app/api/health/route.ts");
  if (!existsSync(routePath)) {
    add("health", "health.check", "Health check /api/health", "FALHA", "rota src/app/api/health/route.ts ausente", true);
    return;
  }
  if (!ONLINE) {
    add("health", "health.check", "Health check /api/health", "PRESENTE", "rota presente; verificação HTTP não executada (use --online)", true);
    return;
  }
  if (!baseUrl) {
    add("health", "health.check", "Health check /api/health", "PRESENTE", "rota presente; APP_URL inválida impede a validação HTTP", true);
    return;
  }
  try {
    const response = await safeFetch(`${baseUrl}/api/health`);
    const body = await response.json().catch(() => ({}));
    const ok = response.status === 200 && body?.status === "ok";
    add(
      "health",
      "health.check",
      "Health check /api/health",
      ok ? "VALIDADO" : "FALHA",
      ok ? "HTTP 200 com status ok" : "resposta diferente do esperado (esperado HTTP 200 com status ok)",
      true,
    );
  } catch (error) {
    add("health", "health.check", "Health check /api/health", "FALHA", `falha HTTP (${safeError(error)})`, true);
  }
}

// ───────────────────────── 8. Segurança (arquivos locais) ─────────────────────────
{
  const checks = [];
  const workflowPath = path.join(ROOT, ".github/workflows/preview-quality-checks.yml");
  const workflowOk =
    existsSync(workflowPath) && /permissions:\s*\r?\n\s+contents:\s*read/.test(readFileSync(workflowPath, "utf8"));
  checks.push({ ok: workflowOk, label: "workflow de CI com permissions contents: read" });
  const dependabotOk = existsSync(path.join(ROOT, ".github/dependabot.yml"));
  checks.push({ ok: dependabotOk, label: "Dependabot configurado" });
  const gitignore = existsSync(path.join(ROOT, ".gitignore")) ? readFileSync(path.join(ROOT, ".gitignore"), "utf8") : "";
  const envIgnored = /(^|\r?\n)\.env(\*|\s|$)/.test(gitignore) || /(^|\r?\n)\.env\*/.test(gitignore);
  checks.push({ ok: envIgnored, label: ".env ignorado no git" });
  const exampleOk = existsSync(path.join(ROOT, ".env.example"));
  checks.push({ ok: exampleOk, label: ".env.example presente" });
  const failed = checks.filter((item) => !item.ok);
  add(
    "security",
    "security.files",
    "Higiene de segurança no repositório",
    failed.length === 0 ? "VALIDADO" : "FALHA",
    failed.length === 0
      ? `${checks.length} verificações locais ok; proteções de branch, CodeQL e secret scanning exigem conferência no GitHub`
      : `faltando: ${failed.map((item) => item.label).join("; ")}`,
    true,
  );
  add(
    "security",
    "security.github",
    "Proteções do GitHub (branch/CodeQL/secret scanning)",
    "PULADO",
    "verificação remota não é feita por este script (ver docs/PENDENCIAS-OPERACIONAIS.md OP-18)",
    false,
  );
}

// ───────────────────────── 9–10. Testes e build ─────────────────────────
function checkTests() {
  if (!RUN_TESTS) {
    const testDir = path.join(ROOT, "tests");
    const count = existsSync(testDir)
      ? readdirSync(testDir).filter((name) => name.endsWith(".test.ts")).length
      : 0;
    add(
      "tests",
      "tests.run",
      "Testes automatizados (vitest/typecheck/lint)",
      count > 0 ? "PRESENTE" : "AUSENTE",
      count > 0 ? `${count} arquivos de teste presentes; não executados (use --tests)` : "nenhum arquivo de teste encontrado",
      true,
    );
    return;
  }
  const test = runNpmScript(["test"], 180_000);
  const typecheck = runNpmScript(["run", "typecheck"], 120_000);
  const lint = runNpmScript(["run", "lint"], 120_000);
  const allOk = test.status === 0 && typecheck.status === 0 && lint.status === 0;
  const testOutput = `${test.stdout || ""}\n${test.stderr || ""}`;
  const passed = /Tests\s+(\d+)\s+passed/.exec(testOutput);
  const detail = allOk
    ? `vitest com ${passed ? passed[1] : "?"} testes; typecheck e lint sem erros`
    : `falhou: vitest=${test.status ?? "?"}, typecheck=${typecheck.status ?? "?"}, lint=${lint.status ?? "?"}${
        test.status !== 0 ? ` (${lastMeaningfulLine(testOutput)})` : ""
      }`;
  add("tests", "tests.run", "Testes automatizados (vitest/typecheck/lint)", allOk ? "VALIDADO" : "FALHA", detail, true);
}

function checkBuild() {
  if (!RUN_BUILD) {
    const hasBuild = existsSync(path.join(ROOT, ".next/BUILD_ID"));
    add(
      "build",
      "build.check",
      "Build de produção",
      hasBuild ? "PRESENTE" : "AUSENTE",
      hasBuild ? "artefato .next/BUILD_ID presente (build anterior); não reexecutado (use --build)" : "sem build local; rode com --build",
      true,
    );
    return;
  }
  const build = runNpmScript(["run", "build"], 300_000);
  const ok = build.status === 0;
  add(
    "build",
    "build.check",
    "Build de produção",
    ok ? "VALIDADO" : "FALHA",
    ok ? "npm run build concluído com sucesso" : `npm run build falhou (exit ${build.status ?? "?"}): ${lastMeaningfulLine(`${build.stdout || ""}\n${build.stderr || ""}`)}`,
    true,
  );
}

async function main() {
  // Testes e build rodam ANTES de importar o Prisma Client. No Windows, o
  // engine nativo do Prisma fica carregado no processo e impede o
  // `prisma generate` do build de renomear a DLL (EPERM). Os resultados são
  // exibidos agrupados por área independentemente da ordem de execução.
  checkTests();
  checkBuild();

  if (CHECK_DB) await checkDatabase();
  else add("db", "db.connection", "Banco acessível", "PULADO", "verificação pulada com --no-db", true);

  await checkWebhook();
  await checkCron();
  await checkHealth();

  const counts = {};
  for (const item of results) counts[item.status] = (counts[item.status] || 0) + 1;
  const blocking = results.filter(
    (item) =>
      item.required &&
      (item.status === "AUSENTE" || item.status === "FALHA" || (STRICT && item.status === "PRESENTE")),
  );
  const exitCode = blocking.length === 0 ? 0 : 1;

  if (JSON_OUTPUT) {
    console.log(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          mode: { online: ONLINE, strict: STRICT, tests: RUN_TESTS, build: RUN_BUILD, db: CHECK_DB },
          envWarnings,
          counts,
          blocking: blocking.map((item) => item.id),
          exitCode,
          results,
        },
        null,
        2,
      ),
    );
    process.exit(exitCode);
  }

  console.log("Checklist automatizado de lançamento — ManageOne");
  console.log(`Modo: ${ONLINE ? "online" : "offline"}${STRICT ? " | strict" : ""}${RUN_TESTS ? " | testes" : ""}${RUN_BUILD ? " | build" : ""}${CHECK_DB ? "" : " | sem banco"}`);
  console.log("Nenhum valor de variável é exibido; nenhuma cobrança, e-mail ou alteração é feita.\n");
  for (const warning of envWarnings) console.log(`[AVISO] ${warning}`);
  if (envWarnings.length) console.log("");

  const areaTitles = {
    env: "Variáveis de ambiente",
    email: "E-mail / recuperação de senha",
    legal: "Documentos legais",
    db: "Banco de dados e migrações",
    webhook: "Webhook Mercado Pago",
    cron: "Cron de conciliação",
    health: "Health check",
    security: "Segurança",
    tests: "Testes",
    build: "Build",
  };
  for (const [area, title] of Object.entries(areaTitles)) {
    const items = results.filter((item) => item.area === area);
    if (!items.length) continue;
    console.log(`== ${title} ==`);
    for (const item of items) {
      const req = item.required ? "" : " (opcional)";
      console.log(`[${item.status.padEnd(8)}] ${item.id.padEnd(30)} ${item.detail}${req}`);
    }
    console.log("");
  }

  const summary = ["AUSENTE", "FALHA", "PRESENTE", "VALIDADO", "PULADO"]
    .map((status) => `${status}=${counts[status] || 0}`)
    .join("  ");
  console.log(`Resumo: ${summary}`);
  if (blocking.length > 0) {
    console.log(`Itens que impedem o lançamento (${blocking.length}): ${blocking.map((item) => item.id).join(", ")}`);
  } else {
    console.log("Nenhum item obrigatório ausente/falho neste modo.");
  }
  if (!STRICT && results.some((item) => item.required && item.status === "PRESENTE")) {
    console.log("Observação: itens PRESENTE não foram validados por completo; use --strict para tratá-los como bloqueio.");
  }
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(`Falha inesperada no checklist: ${safeError(error)}`);
  process.exit(2);
});
