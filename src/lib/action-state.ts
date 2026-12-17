/** Prévia de ação proposta pela IA. Precisa de confirmação explícita antes de executar. */
export type ActionProposal = {
  tool: string;
  label: string;
  changes: string[];
  result: string;
  args: Record<string, string>;
};

export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: string;
  /** Apenas em desenvolvimento, quando não há SMTP configurado. */
  devResetLink?: string;
  /** Ação proposta pela IA aguardando confirmação do usuário. */
  proposal?: ActionProposal;
  /** Recusa de segurança aplicada no backend (política, não prompt). */
  blocked?: boolean;
  /** Detalhes linha a linha de uma operação em lote (ex.: importação CSV). */
  details?: string[];
  /** Segredo exibido uma única vez (ex.: chave de API recém-criada). Nunca persistido. */
  revealedSecret?: string;
};
