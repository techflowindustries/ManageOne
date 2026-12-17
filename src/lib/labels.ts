import type {
  ApiScope,
  AppointmentStatus,
  BankAccountType,
  BiAutomationAction,
  BiAutomationMetric,
  BiAutomationOperator,
  CrmStage,
  DocumentCategory,
  EmployeeContractType,
  FinancialEntryKind,
  FinancialEntryStatus,
  Priority,
  PurchaseOrderStatus,
  QuoteStatus,
  SubscriptionStatus,
  WhatsAppAutomationTrigger,
  WhatsAppConversationStatus,
  WhatsAppMessageSender,
  WhatsAppMessageStatus,
  WorkOrderStatus,
} from "@prisma/client";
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
  AGENDA: "Agenda",
  ORCAMENTOS: "Orçamento",
  CLIENTES: "Clientes",
  ESTOQUE: "Estoque",
  ORDENS: "Ordens de Serviço",
  RELATORIOS: "Relatórios",
  IA: "ManageOne IA",
  FINANCEIRO: "Financeiro",
  CRM: "CRM",
  COMPRAS: "Compras",
  DOCUMENTOS: "Documentos",
  WHATSAPP: "WhatsApp",
} as const;

export const moduleDescription = {
  AGENDA: "Agendamentos, calendário e controle de faltas",
  ORCAMENTOS: "Propostas, aprovações e acompanhamento",
  CLIENTES: "Base de clientes e retorno de atendimento",
  ESTOQUE: "Produtos, movimentações e alertas",
  ORDENS: "Ordens de serviço, prazos e prioridades",
  RELATORIOS: "Indicadores e exportações",
  IA: "Análises e recomendações da operação",
  FINANCEIRO: "Contas a receber e a pagar, categorias e contas",
  CRM: "Pipeline de oportunidades e segmentação de clientes",
  COMPRAS: "Fornecedores, pedidos de compra e recebimento",
  DOCUMENTOS: "Arquivos da empresa com controle de acesso",
  WHATSAPP: "Inbox, IA e automações no WhatsApp Cloud API",
} as const;

export const financialKindLabel: Record<FinancialEntryKind, string> = {
  RECEBER: "A receber",
  PAGAR: "A pagar",
};

export const financialStatusLabel: Record<FinancialEntryStatus, string> = {
  PENDENTE: "Pendente",
  PAGO: "Pago",
  CANCELADO: "Cancelado",
};

export const bankAccountTypeLabel: Record<BankAccountType, string> = {
  CONTA_CORRENTE: "Conta corrente",
  POUPANCA: "Poupança",
  CAIXA: "Caixa",
  OUTRO: "Outro",
};

export const crmStageLabel: Record<CrmStage, string> = {
  NOVO: "Novo",
  CONTATO_FEITO: "Contato feito",
  PROPOSTA: "Proposta",
  NEGOCIACAO: "Negociação",
  GANHO: "Ganho",
  PERDIDO: "Perdido",
};

export const purchaseOrderStatusLabel: Record<PurchaseOrderStatus, string> = {
  RASCUNHO: "Rascunho",
  ENVIADO: "Enviado",
  RECEBIDO: "Recebido",
  CANCELADO: "Cancelado",
};

export const employeeContractTypeLabel: Record<EmployeeContractType, string> = {
  CLT: "CLT",
  PJ: "PJ",
  AUTONOMO: "Autônomo",
  ESTAGIO: "Estágio",
  OUTRO: "Outro",
};

export const documentCategoryLabel: Record<DocumentCategory, string> = {
  CONTRATO: "Contrato",
  FISCAL: "Fiscal",
  RH: "RH",
  CLIENTE: "Cliente",
  OUTRO: "Outro",
};

export const roleLabel = {
  PROPRIETARIO: "Proprietário",
  ADMINISTRADOR: "Administrador",
  FUNCIONARIO: "Funcionário",
} as const;

export const whatsAppConversationStatusLabel: Record<WhatsAppConversationStatus, string> = {
  ABERTA: "Aberta",
  EM_ATENDIMENTO: "Em atendimento",
  ENCERRADA: "Encerrada",
};

export const whatsAppConversationStatusTone: Record<WhatsAppConversationStatus, Tone> = {
  ABERTA: "brand",
  EM_ATENDIMENTO: "warning",
  ENCERRADA: "neutral",
};

export const whatsAppMessageSenderLabel: Record<WhatsAppMessageSender, string> = {
  CONTATO: "Contato",
  EQUIPE: "Equipe",
  IA: "IA",
  AUTOMACAO: "Automação",
};

export const whatsAppMessageStatusLabel: Record<WhatsAppMessageStatus, string> = {
  RECEBIDA: "Recebida",
  ENVIADA: "Enviada",
  ENTREGUE: "Entregue",
  LIDA: "Lida",
  FALHA: "Falha",
};

export const whatsAppAutomationTriggerLabel: Record<WhatsAppAutomationTrigger, string> = {
  PRIMEIRA_MENSAGEM: "Primeira mensagem",
  PALAVRA_CHAVE: "Palavra-chave",
};

export const biMetricLabel: Record<BiAutomationMetric, string> = {
  RECEITA_MES: "Receita do mês",
  ORCAMENTOS_PARADOS: "Orçamentos parados",
  ESTOQUE_BAIXO: "Produtos abaixo do mínimo",
  ORDENS_ATRASADAS: "Ordens atrasadas",
  CLIENTES_INATIVOS: "Clientes inativos",
  CONTAS_VENCIDAS: "Contas vencidas",
};

export const biOperatorLabel: Record<BiAutomationOperator, string> = {
  MAIOR_QUE: "maior que",
  MENOR_QUE: "menor que",
  MAIOR_OU_IGUAL: "maior ou igual a",
  MENOR_OU_IGUAL: "menor ou igual a",
};

export const biActionLabel: Record<BiAutomationAction, string> = {
  CRIAR_LEMBRETE: "Criar lembrete",
  ENVIAR_NOTIFICACAO: "Enviar notificação",
};

export const apiScopeLabel: Record<ApiScope, string> = {
  CUSTOMERS_READ: "Clientes (leitura)",
  APPOINTMENTS_READ: "Agendamentos (leitura)",
  QUOTES_READ: "Orçamentos (leitura)",
  ORDERS_READ: "Ordens de serviço (leitura)",
  PRODUCTS_READ: "Produtos e estoque (leitura)",
  REPORTS_READ: "Resumo operacional (leitura)",
};
