/**
 * Popula o banco LOCAL com uma empresa de demonstração.
 *
 * Todos os registros são fictícios e identificados como demonstração
 * (nomes de clientes, e-mails e telefones não pertencem a pessoas reais).
 * Este script NÃO deve ser executado em produção.
 *
 * Uso:
 *   npm run db:start
 *   npm run seed:demo
 *
 * Variáveis opcionais no .env:
 *   DEMO_OWNER_EMAIL (padrão: demo@gestao360.local)
 *   DEMO_PASSWORD    (padrão: definida abaixo; troque se quiser)
 *
 * Se o e-mail de demonstração já existir, o script não altera nada.
 */
import "dotenv/config";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { PrismaClient } from "@prisma/client";
import { hashPassword, validatePasswordStrength } from "../src/lib/auth/password";

const db = new PrismaClient();
const TZ = "America/Sao_Paulo";

const OWNER_EMAIL = (process.env.DEMO_OWNER_EMAIL || "demo@gestao360.local").toLowerCase();
const STAFF_EMAIL = "equipe.demo@gestao360.local";
const PASSWORD = process.env.DEMO_PASSWORD || "Demo360!2026";

const today = formatInTimeZone(new Date(), TZ, "yyyy-MM-dd");

function at(dayOffset: number, time: string): Date {
  const base = fromZonedTime(`${today}T12:00:00`, TZ);
  const shifted = new Date(base.getTime() + dayOffset * 86_400_000);
  const dayKey = formatInTimeZone(shifted, TZ, "yyyy-MM-dd");
  return fromZonedTime(`${dayKey}T${time}:00`, TZ);
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    console.error("[seed:demo] Recusado: NODE_ENV=production. Dados de demonstração não vão para produção.");
    process.exit(1);
  }

  const strengthIssue = validatePasswordStrength(PASSWORD);
  if (strengthIssue) {
    console.error(`[seed:demo] Senha de demonstração inválida: ${strengthIssue}`);
    process.exit(1);
  }

  const existing = await db.user.findUnique({ where: { email: OWNER_EMAIL } });
  if (existing) {
    console.log(
      `[seed:demo] Já existe um usuário com ${OWNER_EMAIL}. Nada foi alterado.\n` +
        `Para uma nova base de demonstração, use outro DEMO_OWNER_EMAIL (ex.: demo2@gestao360.local).`,
    );
    return;
  }

  const passwordHash = await hashPassword(PASSWORD);

  const { company, owner } = await db.$transaction(async (tx) => {
    const owner = await tx.user.create({
      data: {
        name: "Proprietário Demonstração",
        email: OWNER_EMAIL,
        passwordHash,
      },
    });

    const staff = await tx.user.create({
      data: {
        name: "Funcionário Demonstração",
        email: STAFF_EMAIL,
        passwordHash,
      },
    });

    const company = await tx.company.create({
      data: {
        name: "Empresa Demonstração 360",
        businessType: "Barbearia (dados de demonstração)",
        phone: null,
        timezone: TZ,
        settings: {
          create: {
            onboardingCompleted: true,
            aiMonthlyLimit: 20,
            appointmentReminderHours: 24,
          },
        },
        modules: {
          create: [
            { key: "AGENDA" },
            { key: "ORCAMENTOS" },
            { key: "CLIENTES" },
            { key: "ESTOQUE" },
            { key: "ORDENS" },
            { key: "RELATORIOS" },
            { key: "IA" },
          ],
        },
        subscription: {
          // Registro de demonstração: criado pelo script local, sem cobrança.
          // Não há Payment associado — nenhum pagamento é simulado.
          create: {
            status: "ATIVA",
            startedAt: at(-40, "12:00"),
            currentPeriodStart: at(-10, "12:00"),
            currentPeriodEnd: at(20, "12:00"),
            notes: "Assinatura de demonstração criada por scripts/seed-demo.ts. Não representa pagamento real.",
          },
        },
      },
    });

    await tx.membership.create({
      data: { userId: owner.id, companyId: company.id, role: "PROPRIETARIO" },
    });

    await tx.membership.create({
      data: {
        userId: staff.id,
        companyId: company.id,
        role: "FUNCIONARIO",
        jobTitle: "Barbeiro",
        moduleAccess: ["AGENDA", "CLIENTES", "ORDENS", "ESTOQUE"],
      },
    });

    const services = await Promise.all(
      [
        { name: "Corte masculino", durationMin: 40, priceCents: 6000, description: "Corte com máquina e tesoura." },
        { name: "Barba", durationMin: 30, priceCents: 4000, description: "Barba com toalha quente." },
        { name: "Corte + barba", durationMin: 70, priceCents: 9000, description: "Combo completo." },
      ].map((data) => tx.service.create({ data: { ...data, companyId: company.id } })),
    );

    const customers = await Promise.all(
      [
        { name: "Cliente Demonstração A", phone: null, marketingOptIn: true },
        { name: "Cliente Demonstração B", phone: null, marketingOptIn: false },
        { name: "Cliente Demonstração C", phone: null, marketingOptIn: true },
        { name: "Cliente Demonstração D", phone: null, marketingOptIn: false },
      ].map((data) =>
        tx.customer.create({
          data: {
            ...data,
            companyId: company.id,
            notes: "Cadastro fictício criado por seed-demo.",
            lastInteractionAt: at(-3, "10:00"),
          },
        }),
      ),
    );

    const [a, b, c, d] = customers;
    const [corte, barba, combo] = services;

    const appointments = [
      { customerId: a.id, serviceId: combo.id, employeeId: staff.id, title: combo.name, startsAt: at(0, "09:00"), endsAt: at(0, "10:10"), status: "CONCLUIDO" as const, priceCents: combo.priceCents },
      { customerId: b.id, serviceId: corte.id, employeeId: owner.id, title: corte.name, startsAt: at(0, "11:00"), endsAt: at(0, "11:40"), status: "CONFIRMADO" as const, priceCents: corte.priceCents },
      { customerId: c.id, serviceId: barba.id, employeeId: owner.id, title: barba.name, startsAt: at(0, "15:00"), endsAt: at(0, "15:30"), status: "AGENDADO" as const, priceCents: barba.priceCents },
      { customerId: d.id, serviceId: corte.id, employeeId: staff.id, title: corte.name, startsAt: at(1, "10:00"), endsAt: at(1, "10:40"), status: "AGENDADO" as const, priceCents: corte.priceCents },
      { customerId: a.id, serviceId: corte.id, employeeId: staff.id, title: corte.name, startsAt: at(-2, "09:30"), endsAt: at(-2, "10:10"), status: "CONCLUIDO" as const, priceCents: corte.priceCents },
      { customerId: b.id, serviceId: barba.id, employeeId: owner.id, title: barba.name, startsAt: at(-5, "16:00"), endsAt: at(-5, "16:30"), status: "CONCLUIDO" as const, priceCents: barba.priceCents },
      { customerId: c.id, serviceId: combo.id, employeeId: staff.id, title: combo.name, startsAt: at(-8, "14:00"), endsAt: at(-8, "15:10"), status: "CONCLUIDO" as const, priceCents: combo.priceCents },
      { customerId: d.id, serviceId: corte.id, employeeId: owner.id, title: corte.name, startsAt: at(-12, "10:00"), endsAt: at(-12, "10:40"), status: "NAO_COMPARECEU" as const, priceCents: corte.priceCents },
    ];

    for (const data of appointments) {
      await tx.appointment.create({
        data: { ...data, companyId: company.id, createdById: owner.id },
      });
    }

    const quotes = [
      {
        number: 1,
        customerId: a.id,
        status: "APROVADO" as const,
        validUntil: at(7, "23:59"),
        notes: "Orçamento fictício para demonstração.",
        discountCents: 500,
        sentAt: at(-4, "09:00"),
        decidedAt: at(-3, "10:00"),
        items: [
          { description: "Combo corte + barba", quantity: 1, unitPriceCents: 9000 },
          { description: "Pomada modelo", quantity: 1, unitPriceCents: 3500 },
        ],
      },
      {
        number: 2,
        customerId: b.id,
        status: "ENVIADO" as const,
        validUntil: at(10, "23:59"),
        notes: null,
        discountCents: 0,
        sentAt: at(-1, "11:00"),
        decidedAt: null,
        items: [{ description: "Corte masculino", quantity: 2, unitPriceCents: 6000 }],
      },
    ];

    for (const quote of quotes) {
      const subtotal = quote.items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
      await tx.quote.create({
        data: {
          companyId: company.id,
          number: quote.number,
          customerId: quote.customerId,
          status: quote.status,
          validUntil: quote.validUntil,
          notes: quote.notes,
          subtotalCents: subtotal,
          discountCents: quote.discountCents,
          totalCents: subtotal - quote.discountCents,
          sentAt: quote.sentAt,
          decidedAt: quote.decidedAt,
          createdById: owner.id,
          items: { create: quote.items.map((item) => ({ ...item, totalCents: item.quantity * item.unitPriceCents })) },
        },
      });
    }

    const categories = await Promise.all(
      ["Cabelo", "Acessórios"].map((name) => tx.category.create({ data: { companyId: company.id, name } })),
    );

    const products = [
      { code: "DEMO-001", name: "Pomada modelo 100g", categoryId: categories[0].id, quantity: 12, minStock: 4, costCents: 1800, priceCents: 3500 },
      { code: "DEMO-002", name: "Shampoo modelo 250ml", categoryId: categories[0].id, quantity: 8, minStock: 3, costCents: 2200, priceCents: 4500 },
      { code: "DEMO-003", name: "Cera modelo 80g", categoryId: categories[1].id, quantity: 1, minStock: 5, costCents: 2100, priceCents: 3900 },
    ];

    for (const data of products) {
      const product = await tx.product.create({ data: { ...data, companyId: company.id } });
      await tx.stockMovement.create({
        data: {
          companyId: company.id,
          productId: product.id,
          type: "ENTRADA",
          quantity: product.quantity,
          previousQuantity: 0,
          newQuantity: product.quantity,
          reason: "Carga inicial fictícia (demonstração)",
          userId: owner.id,
        },
      });
    }

    const workOrders = [
      { number: 1, customerId: a.id, description: "Ajuste de máquina de corte", assigneeId: staff.id, dueAt: at(1, "18:00"), priority: "MEDIA" as const, status: "EM_ANDAMENTO" as const, valueCents: 0 },
      { number: 2, customerId: b.id, description: "Separação de produtos para retirada", assigneeId: owner.id, dueAt: at(2, "12:00"), priority: "ALTA" as const, status: "ABERTA" as const, valueCents: 3500 },
      { number: 3, customerId: c.id, description: "Revisão do atendimento de ontem", assigneeId: null, dueAt: at(-1, "18:00"), priority: "BAIXA" as const, status: "CONCLUIDA" as const, valueCents: 0 },
    ];

    for (const data of workOrders) {
      await tx.workOrder.create({
        data: {
          ...data,
          companyId: company.id,
          createdById: owner.id,
          notes: "Ordem fictícia criada por seed-demo.",
          completedAt: data.status === "CONCLUIDA" ? at(-1, "17:30") : null,
        },
      });
    }

    await tx.reminder.createMany({
      data: [
        {
          companyId: company.id,
          type: "CLIENTE",
          title: "Retornar contato com Cliente Demonstração B",
          description: "Lembrete fictício de demonstração.",
          dueAt: at(-1, "09:00"),
          priority: "ALTA",
          sourceKey: "demo-retorno-b",
          createdById: owner.id,
        },
        {
          companyId: company.id,
          type: "ESTOQUE",
          title: "Repor cera modelo (estoque baixo)",
          description: "Lembrete fictício de demonstração.",
          dueAt: at(1, "09:00"),
          priority: "MEDIA",
          sourceKey: "demo-repor-cera",
          createdById: owner.id,
        },
      ],
    });

    await tx.notification.createMany({
      data: [
        {
          companyId: company.id,
          type: "AGENDAMENTO",
          title: "Atendimento hoje às 11:00",
          message: "Cliente Demonstração B — Corte masculino.",
          priority: "MEDIA",
          link: "/agenda",
        },
        {
          companyId: company.id,
          type: "ESTOQUE",
          title: "Estoque baixo: Cera modelo 80g",
          message: "Saldo atual (1) abaixo do mínimo (5).",
          priority: "ALTA",
          link: "/estoque",
        },
      ],
    });

    return { company, owner };
  });

  console.log("\nEmpresa de demonstração criada.");
  console.log(`  Empresa: ${company.name}`);
  console.log(`  Proprietário: ${OWNER_EMAIL}  (senha: ${PASSWORD})`);
  console.log(`  Funcionário:  ${STAFF_EMAIL}  (mesma senha)`);
  console.log(`  Empresa ID:   ${company.id}`);
  console.log("\nTodos os nomes, valores e registros são fictícios.\n");
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
