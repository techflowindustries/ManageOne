/**
 * Regras puras da verificação de identidade das solicitações LGPD.
 * O método e a evidência resumida são gravados no AuditLog (metadata), sem
 * armazenar documentos ou dados pessoais excessivos.
 */
export const IDENTITY_VERIFICATION_METHODS = {
  email_cadastrado: "Resposta ao e-mail cadastrado na conta",
  whatsapp_cadastrado: "Confirmação por WhatsApp/telefone cadastrado",
  atendimento_autenticado: "Atendimento autenticado (sessão do titular)",
  outro: "Outro canal documentado",
} as const;

export type IdentityVerificationMethod = keyof typeof IDENTITY_VERIFICATION_METHODS;

export const IDENTITY_EVIDENCE_MIN = 10;
export const IDENTITY_EVIDENCE_MAX = 500;

export function isIdentityVerificationMethod(value: string): value is IdentityVerificationMethod {
  return Object.prototype.hasOwnProperty.call(IDENTITY_VERIFICATION_METHODS, value);
}

export function identityVerificationMethodLabel(method: string | null | undefined): string {
  if (!method) return "Método não registrado";
  return isIdentityVerificationMethod(method) ? IDENTITY_VERIFICATION_METHODS[method] : method;
}

/** Normaliza espaços e limita o tamanho da evidência resumida. */
export function normalizeIdentityEvidence(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, IDENTITY_EVIDENCE_MAX);
}

export type ParsedIdentityVerification = {
  method: string;
  methodLabel: string;
  evidence: string;
};

/**
 * Interpreta o metadata Json do evento `privacy_request.identity_verified`.
 * Retorna null para metadados ausentes/legados (verificação sem método).
 */
export function parseIdentityVerificationMetadata(metadata: unknown): ParsedIdentityVerification | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const record = metadata as { method?: unknown; evidence?: unknown };
  const method = typeof record.method === "string" ? record.method.slice(0, 60) : "";
  const evidence = normalizeIdentityEvidence(record.evidence);
  if (!method && !evidence) return null;
  return {
    method: method || "outro",
    methodLabel: identityVerificationMethodLabel(method),
    evidence,
  };
}
