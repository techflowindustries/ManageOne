import { describe, expect, it } from "vitest";
import type { ModuleKey } from "@prisma/client";
import {
  canAccessModule,
  canAssignRole,
  canManageMember,
  canResetMemberCredentials,
  isManager,
  isOwner,
  moduleEnabled,
  safeNextPath,
  type ModuleAccessLike,
} from "@/lib/permissions";

function membership(
  role: ModuleAccessLike["role"],
  moduleAccess: ModuleKey[],
  modules: { key: ModuleKey; enabled: boolean }[] = [],
): ModuleAccessLike {
  return { role, moduleAccess, company: { modules } };
}

describe("perfis", () => {
  it("somente PROPRIETARIO é dono", () => {
    expect(isOwner("PROPRIETARIO")).toBe(true);
    expect(isOwner("ADMINISTRADOR")).toBe(false);
    expect(isOwner("FUNCIONARIO")).toBe(false);
  });

  it("proprietário e administrador gerenciam", () => {
    expect(isManager("PROPRIETARIO")).toBe(true);
    expect(isManager("ADMINISTRADOR")).toBe(true);
    expect(isManager("FUNCIONARIO")).toBe(false);
  });
});

describe("acesso a módulos", () => {
  it("gestor acessa qualquer módulo ativo, mesmo sem liberação individual", () => {
    expect(canAccessModule(membership("PROPRIETARIO", []), "ESTOQUE")).toBe(true);
    expect(canAccessModule(membership("ADMINISTRADOR", []), "ORCAMENTOS")).toBe(true);
  });

  it("funcionário só acessa o que foi liberado", () => {
    const staff = membership("FUNCIONARIO", ["AGENDA", "CLIENTES"]);
    expect(canAccessModule(staff, "AGENDA")).toBe(true);
    expect(canAccessModule(staff, "ESTOQUE")).toBe(false);
  });

  it("módulo desligado bloqueia inclusive o proprietário", () => {
    const owner = membership("PROPRIETARIO", [], [{ key: "IA", enabled: false }]);
    expect(moduleEnabled(owner, "IA")).toBe(false);
    expect(canAccessModule(owner, "IA")).toBe(false);
  });

  it("sem registro de módulo, considera habilitado (padrão do cadastro)", () => {
    expect(canAccessModule(membership("PROPRIETARIO", []), "RELATORIOS")).toBe(true);
  });
});

describe("safeNextPath", () => {
  it("aceita caminho interno", () => {
    expect(safeNextPath("/painel", "/")).toBe("/painel");
    expect(safeNextPath("/agenda?dia=2026-12-12", "/")).toBe("/agenda?dia=2026-12-12");
  });

  it("bloqueia redirecionamento aberto", () => {
    expect(safeNextPath("https://evil.example", "/")).toBe("/");
    expect(safeNextPath("//evil.example", "/")).toBe("/");
    expect(safeNextPath("/\\evil.example", "/")).toBe("/");
    expect(safeNextPath("painel", "/")).toBe("/");
    expect(safeNextPath(null, "/")).toBe("/");
  });

  it("bloqueia caracteres de controle e espaços que navegadores normalizam para //", () => {
    expect(safeNextPath("/\t/evil.example", "/")).toBe("/");
    expect(safeNextPath("/\n/evil.example", "/")).toBe("/");
    expect(safeNextPath("/\r/evil.example", "/")).toBe("/");
    expect(safeNextPath("/ /evil.example", "/")).toBe("/");
    expect(safeNextPath("/\u0000evil.example", "/")).toBe("/");
  });

  it("bloqueia tentativa de sair da origem via parser de URL", () => {
    expect(safeNextPath("/@evil.example", "/")).toBe("/@evil.example");
    expect(safeNextPath("/.//evil.example", "/")).toBe("/.//evil.example");
  });
});

describe("gestão de equipe", () => {
  const base = { actorUserId: "actor-1", targetUserId: "user-2" };

  it("proprietário gerencia funcionário e administrador", () => {
    expect(canManageMember({ ...base, actorRole: "PROPRIETARIO", targetRole: "FUNCIONARIO" }).ok).toBe(true);
    expect(canManageMember({ ...base, actorRole: "PROPRIETARIO", targetRole: "ADMINISTRADOR" }).ok).toBe(true);
  });

  it("administrador gerencia funcionário, mas nunca outro administrador", () => {
    expect(canManageMember({ ...base, actorRole: "ADMINISTRADOR", targetRole: "FUNCIONARIO" }).ok).toBe(true);
    const other = canManageMember({ ...base, actorRole: "ADMINISTRADOR", targetRole: "ADMINISTRADOR" });
    expect(other.ok).toBe(false);
  });

  it("ninguém altera o proprietário", () => {
    for (const actorRole of ["PROPRIETARIO", "ADMINISTRADOR"] as const) {
      expect(canManageMember({ ...base, actorRole, targetRole: "PROPRIETARIO" }).ok).toBe(false);
    }
  });

  it("ninguém altera o próprio acesso", () => {
    const self = canManageMember({
      actorRole: "PROPRIETARIO",
      actorUserId: "same",
      targetUserId: "same",
      targetRole: "PROPRIETARIO",
    });
    expect(self.ok).toBe(false);
  });

  it("funcionário não gerencia ninguém", () => {
    expect(canManageMember({ ...base, actorRole: "FUNCIONARIO", targetRole: "FUNCIONARIO" }).ok).toBe(false);
  });

  it("apenas o proprietário cria administradores", () => {
    expect(canAssignRole("PROPRIETARIO", "ADMINISTRADOR")).toBe(true);
    expect(canAssignRole("ADMINISTRADOR", "ADMINISTRADOR")).toBe(false);
    expect(canAssignRole("ADMINISTRADOR", "FUNCIONARIO")).toBe(true);
    expect(canAssignRole("FUNCIONARIO", "FUNCIONARIO")).toBe(false);
  });
});

describe("redefinição de senha de membro (isolamento entre empresas)", () => {
  const base = {
    actorUserId: "actor-1",
    targetUserId: "user-2",
    actorRole: "PROPRIETARIO" as const,
    targetRole: "FUNCIONARIO" as const,
    targetMembershipActive: true,
    targetUserActive: true,
    targetIsPlatformAdmin: false,
    targetHasOtherActiveMembership: false,
  };

  it("permite ao gestor redefinir senha de vínculo ativo da própria empresa", () => {
    expect(canResetMemberCredentials(base).ok).toBe(true);
    expect(canResetMemberCredentials({ ...base, actorRole: "ADMINISTRADOR" }).ok).toBe(true);
  });

  it("recusa vínculo inativo (pessoa já removida da empresa)", () => {
    const result = canResetMemberCredentials({ ...base, targetMembershipActive: false });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/inativo/i);
  });

  it("recusa conta que também está ativa em outra empresa", () => {
    const result = canResetMemberCredentials({ ...base, targetHasOtherActiveMembership: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/outra empresa/i);
  });

  it("recusa administrador da plataforma e usuário inativo", () => {
    expect(canResetMemberCredentials({ ...base, targetIsPlatformAdmin: true }).ok).toBe(false);
    expect(canResetMemberCredentials({ ...base, targetUserActive: false }).ok).toBe(false);
  });

  it("mantém as regras de papel (admin não redefine outro admin; ninguém altera o proprietário)", () => {
    expect(canResetMemberCredentials({ ...base, actorRole: "ADMINISTRADOR", targetRole: "ADMINISTRADOR" }).ok).toBe(false);
    expect(canResetMemberCredentials({ ...base, targetRole: "PROPRIETARIO" }).ok).toBe(false);
    expect(canResetMemberCredentials({ ...base, actorRole: "FUNCIONARIO" }).ok).toBe(false);
  });
});
