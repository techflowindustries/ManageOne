import type { AppointmentStatus, Priority, QuoteStatus, SubscriptionStatus, WorkOrderStatus } from "@prisma/client";
import type { Tone } from "@/components/ui/badge";

export const appointmentStatusLabel: Record<AppointmentStatus, string> = {
  AGENDADO: "Agendado",
  CONFIRMADO: "Confirmado",
  CONCLUIDO: "Concluído",
  CANCELADO: "Cancelado",
  NAO_COMPARECEU: "Não compareceu",
};

export const appointmentStatusTone: Record<AppointmentStatus, Tone> = {
  AGENDADO: "brand",
  CONFIRMADO: "navy",
  CONCLUIDO: "success",
  CANCELADO: "neutral",
  NAO_COMPARECEU: "danger",
};

export const quoteStatusLabel: Record<QuoteStatus, string> = {
  RASCUNHO: "Rascunho",
  ENVIADO: "Enviado",
  AGUARDANDO: "Aguardando resposta",
  APROVADO: "Aprovado",
  RECUSADO: "Recusado",
  EXPIRADO: "Expirado",
};

export const quoteStatusTone: Record<QuoteStatus, Tone> = {
  RASCUNHO: "neutral",
  ENVIADO: "brand",
  AGUARDANDO: "warning",
  APROVADO: "success",
  RECUSADO: "danger",
  EXPIRADO: "neutral",
};

export const workOrderStatusLabel: Record<WorkOrderStatus, string> = {
  ABERTA: "Aberta",
  EM_ANDAMENTO: "Em andamento",
  AGUARDANDO: "Aguardando",
  CONCLUIDA: "Concluída",
  CANCELADA: "Cancelada",
};

export const workOrderStatusTone: Record<WorkOrderStatus, Tone> = {
  ABERTA: "brand",
  EM_ANDAMENTO: "navy",
  AGUARDANDO: "warning",
  CONCLUIDA: "success",
  CANCELADA: "neutral",
};

export const priorityLabel: Record<Priority, string> = {
  BAIXA: "Baixa",
  MEDIA: "Média",
  ALTA: "Alta",
  URGENTE: "Urgente",
};

export const priorityTone: Record<Priority, Tone> = {
  BAIXA: "neutral",
  MEDIA: "brand",
  ALTA: "warning",
  URGENTE: "danger",
};

export const subscriptionStatusLabel: Record<SubscriptionStatus, string> = {
  AGUARDANDO_PAGAMENTO: "Aguardando pagamento",
  ATIVA: "Ativa",
  VENCIDA: "Vencida",
  SUSPENSA: "Suspensa",
  CANCELADA: "Cancelada",
};

export const subscriptionStatusTone: Record<SubscriptionStatus, Tone> = {
  AGUARDANDO_PAGAMENTO: "warning",
  ATIVA: "success",
  VENCIDA: "danger",
  SUSPENSA: "warning",
  CANCELADA: "neutral",
};

export const moduleLabel = {
  AGENDA: "Anti-Falta",
  ORCAMENTOS: "OrçamentoControl",
  CLIENTES: "RetornoPro",
  ESTOQUE: "EstoqueAlerta",
  ORDENS: "OrdemPro",
  RELATORIOS: "Relatórios",
  IA: "ManageOne IA",
} as const;

export const moduleDescription = {
  AGENDA: "Agendamentos, calendário e controle de faltas",
  ORCAMENTOS: "Propostas, aprovações e acompanhamento",
  CLIENTES: "Base de clientes e retorno de atendimento",
  ESTOQUE: "Produtos, movimentações e alertas",
  ORDENS: "Ordens de serviço, prazos e prioridades",
  RELATORIOS: "Indicadores e exportações",
  IA: "Análises e recomendações da operação",
} as const;

export const roleLabel = {
  PROPRIETARIO: "Proprietário",
  ADMINISTRADOR: "Administrador",
  FUNCIONARIO: "Funcionário",
} as const;
