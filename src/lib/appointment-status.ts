/**
 * Regras puras de transição de status de agendamento (sem banco), para que
 * telas e ações do servidor usem exatamente a mesma regra.
 */
export type AppointmentStatusLike = "AGENDADO" | "CONFIRMADO" | "CONCLUIDO" | "CANCELADO" | "NAO_COMPARECEU";

export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatusLike, readonly AppointmentStatusLike[]> = {
  AGENDADO: ["CONFIRMADO", "CONCLUIDO", "NAO_COMPARECEU", "CANCELADO"],
  CONFIRMADO: ["CONCLUIDO", "NAO_COMPARECEU", "CANCELADO"],
  // Reaberturas: só gestor pode desfazer um encerramento ou uma falta.
  CONCLUIDO: ["CONFIRMADO"],
  CANCELADO: ["AGENDADO"],
  NAO_COMPARECEU: ["AGENDADO"],
};

const REOPENING_FROM: readonly AppointmentStatusLike[] = ["CONCLUIDO", "CANCELADO", "NAO_COMPARECEU"];

export function isAppointmentReopen(from: AppointmentStatusLike, to: AppointmentStatusLike): boolean {
  return REOPENING_FROM.includes(from) && APPOINTMENT_TRANSITIONS[from].includes(to);
}

export function canTransitionAppointmentStatus({
  from,
  to,
  isManager,
}: {
  from: AppointmentStatusLike;
  to: AppointmentStatusLike;
  isManager: boolean;
}): { ok: boolean; error?: string } {
  if (from === to) return { ok: false, error: "Status já está atualizado." };
  if (!APPOINTMENT_TRANSITIONS[from].includes(to)) {
    return { ok: false, error: "Transição de status não permitida para este agendamento." };
  }
  const managerOnly =
    to === "CANCELADO" || to === "NAO_COMPARECEU" || isAppointmentReopen(from, to);
  if (managerOnly && !isManager) {
    return {
      ok: false,
      error: "Somente proprietário ou administrador pode cancelar, registrar falta ou reabrir agendamentos.",
    };
  }
  return { ok: true };
}
