import { describe, expect, it } from "vitest";
import {
  IDENTITY_EVIDENCE_MAX,
  IDENTITY_VERIFICATION_METHODS,
  identityVerificationMethodLabel,
  isIdentityVerificationMethod,
  normalizeIdentityEvidence,
  parseIdentityVerificationMetadata,
} from "@/lib/privacy-identity";

describe("verificação de identidade LGPD", () => {
  it("aceita apenas métodos conhecidos", () => {
    expect(isIdentityVerificationMethod("email_cadastrado")).toBe(true);
    expect(isIdentityVerificationMethod("whatsapp_cadastrado")).toBe(true);
    expect(isIdentityVerificationMethod("documento_falso")).toBe(false);
    expect(isIdentityVerificationMethod("")).toBe(false);
    expect(Object.keys(IDENTITY_VERIFICATION_METHODS)).toContain("outro");
  });

  it("normaliza espaços e limita a evidência", () => {
    expect(normalizeIdentityEvidence("  respondeu   ao e-mail  ")).toBe("respondeu ao e-mail");
    expect(normalizeIdentityEvidence("x".repeat(900))).toHaveLength(IDENTITY_EVIDENCE_MAX);
    expect(normalizeIdentityEvidence(null)).toBe("");
    expect(normalizeIdentityEvidence(123)).toBe("");
  });

  it("interpreta o metadata do evento de auditoria", () => {
    const parsed = parseIdentityVerificationMetadata({
      method: "email_cadastrado",
      evidence: "Respondido ao e-mail da conta em 12/12/2026.",
    });
    expect(parsed).toEqual({
      method: "email_cadastrado",
      methodLabel: IDENTITY_VERIFICATION_METHODS.email_cadastrado,
      evidence: "Respondido ao e-mail da conta em 12/12/2026.",
    });
  });

  it("trata metadados legados ou inválidos como não registrados", () => {
    expect(parseIdentityVerificationMetadata(null)).toBeNull();
    expect(parseIdentityVerificationMetadata({})).toBeNull();
    expect(parseIdentityVerificationMetadata("texto")).toBeNull();
    expect(parseIdentityVerificationMetadata([])).toBeNull();
    expect(identityVerificationMethodLabel(null)).toBe("Método não registrado");
    expect(identityVerificationMethodLabel("metodo_antigo")).toBe("metodo_antigo");
  });
});
