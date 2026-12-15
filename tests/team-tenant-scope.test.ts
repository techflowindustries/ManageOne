import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const actionsSource = readFileSync(
  path.join(process.cwd(), "src", "app", "(app)", "equipe", "actions.ts"),
  "utf8",
).replace(/\r\n/g, "\n");

function actionBody(name: string): string {
  const start = actionsSource.indexOf(`export async function ${name}`);
  if (start < 0) throw new Error(`Action ausente: ${name}`);
  const rest = actionsSource.slice(start);
  const next = rest.slice(1).search(/\nexport (async )?function /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("isolamento multi-tenant nas ações de equipe", () => {
  it("redefinição de senha revalida vínculo ativo, conta global e vínculo em outra empresa", () => {
    const body = actionBody("resetMemberPasswordAction");
    expect(body).toContain("canResetMemberCredentials");
    expect(body).toContain("targetMembershipActive");
    expect(body).toContain("targetIsPlatformAdmin");
    expect(body).toContain("companyId: { not: companyId }");
    // Rechecagem dentro da transação, antes do update da senha.
    expect(body).toContain("tx.membership.findFirst");
    expect(body).toContain("tx.user.updateMany");
  });

  it("atualização de membro sempre limita o alvo à empresa da sessão", () => {
    const body = actionBody("updateMemberAction");
    expect(body).toContain("where: { id: membershipId, companyId }");
    expect(body).toContain("where: { id: membershipId, companyId },");
    expect(body).toMatch(/updateMany\(\{\s*where: \{ id: membershipId, companyId \}/);
    // Nenhuma consulta por id sem companyId dentro da action.
    expect(body).not.toMatch(/db\.membership\.findFirst\(\{\s*where: \{ id: membershipId \}/);
  });

  it("desativar um vínculo encerra somente as sessões da empresa atual", () => {
    const body = actionBody("updateMemberAction");
    expect(body).toMatch(
      /tx\.session\.deleteMany\(\{\s*where: \{ userId: current\.userId, activeCompanyId: companyId \},?\s*\}\)/,
    );
    expect(body).not.toContain("tx.session.deleteMany({ where: { userId: current.userId } })");
  });
});
