/**
 * Cria ou promove o administrador global da plataforma.
 *
 * Uso (sempre local, nunca pelo navegador):
 *   1. Edite ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD no .env, ou rode sem
 *      essas variáveis para informar os dados no terminal.
 *   2. npm run admin:create
 *
 * O papel de administrador global NÃO pode ser concedido pela interface do
 * produto: somente este script, executado por quem tem acesso ao servidor.
 */
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { PrismaClient } from "@prisma/client";
import { hashPassword, validatePasswordStrength } from "../src/lib/auth/password";

const db = new PrismaClient();

function fail(message: string): never {
  console.error(`\n[admin:create] ${message}\n`);
  process.exit(1);
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function main() {
  const emailFromEnv = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const passwordFromEnv = process.env.ADMIN_PASSWORD || "";
  const nameFromEnv = (process.env.ADMIN_NAME || "").trim();

  let email = emailFromEnv;
  let password = passwordFromEnv;
  let name = nameFromEnv;

  const interactive = stdin.isTTY && !emailFromEnv;
  if (interactive) {
    console.log("Criação do administrador global do ManageOne");
    email = (await ask("E-mail do administrador: ")).toLowerCase();
    name = await ask("Nome completo: ");
  }

  // Aceita e-mail ou um identificador simples (ex.: "adm") para contas administrativas.
  const validIdentifier =
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || /^[a-z0-9._-]{2,64}$/.test(email);
  if (!email || !validIdentifier) {
    fail("Informe um e-mail ou usuário válido em ADMIN_EMAIL ou no terminal.");
  }

  const existing = await db.user.findUnique({ where: { email } });

  if (existing) {
    if (!password) {
      if (stdin.isTTY) {
        password = await ask("O usuário já existe. Informe a senha atual dele para confirmar: ");
      } else {
        fail(
          "O usuário já existe. Defina ADMIN_PASSWORD no .env para redefinir a senha e promover a administrador.",
        );
      }
    }

    const { verifyPassword } = await import("../src/lib/auth/password");
    const valid = await verifyPassword(password, existing.passwordHash);

    // Sem senha válida, a promoção não acontece: o script não deve ser um
    // atalho para qualquer pessoa no servidor transformar uma conta em admin.
    if (!valid) fail("Senha incorreta. Nenhuma alteração foi feita.");

    if (existing.isPlatformAdmin) {
      console.log(`\nO usuário ${existing.email} já é administrador global. Nada a fazer.\n`);
      return;
    }

    const updated = await db.user.update({
      where: { id: existing.id },
      data: { isPlatformAdmin: true, status: "ATIVO" },
      select: { id: true, email: true, name: true },
    });

    await db.auditLog.create({
      data: {
        actorUserId: updated.id,
        action: "platform_admin.promoted",
        entity: "User",
        entityId: updated.id,
        metadata: { via: "scripts/create-admin.ts" },
      },
    });

    console.log(`\nAdministrador global habilitado: ${updated.name} <${updated.email}>\n`);
    return;
  }

  if (!password) {
    fail("Usuário novo: defina ADMIN_PASSWORD (mínimo 10 caracteres, letras e números).");
  }

  const strengthIssue = validatePasswordStrength(password);
  if (strengthIssue) fail(strengthIssue);

  if (!name) fail("Informe o nome do administrador em ADMIN_NAME.");

  const passwordHash = await hashPassword(password);

  const user = await db.user.create({
    data: {
      name,
      email,
      passwordHash,
      isPlatformAdmin: true,
      status: "ATIVO",
    },
    select: { id: true, email: true, name: true },
  });

  await db.auditLog.create({
    data: {
      actorUserId: user.id,
      action: "platform_admin.created",
      entity: "User",
      entityId: user.id,
      metadata: { via: "scripts/create-admin.ts" },
    },
  });

  console.log(`\nAdministrador global criado: ${user.name} <${user.email}>`);
  console.log("Acesse /admin com este e-mail e a senha definida.\n");
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
