const labels: Record<string, string> = {
  "auth.register": "criou a conta",
  "auth.login": "entrou no sistema",
  "auth.login_failed": "tentativa de login falhou",
  "auth.password_reset_requested": "solicitou redefinição de senha",
  "auth.password_reset_completed": "redefiniu a senha",
  "company.onboarding_completed": "concluiu o onboarding",
  "company.updated": "atualizou os dados da empresa",
  "company.settings_updated": "alterou as configurações",
  "company.module_toggled": "alterou um módulo",
  "member.created": "adicionou um funcionário",
  "member.updated": "alterou um funcionário",
  "member.deactivated": "desativou um funcionário",
  "customer.created": "cadastrou um cliente",
  "customer.updated": "atualizou um cliente",
  "service.created": "cadastrou um serviço",
  "appointment.created": "criou um agendamento",
  "appointment.updated": "atualizou um agendamento",
  "appointment.status_changed": "alterou o status de um agendamento",
  "quote.created": "criou um orçamento",
  "quote.updated": "atualizou um orçamento",
  "quote.status_changed": "alterou o status de um orçamento",
  "product.created": "cadastrou um produto",
  "product.updated": "atualizou um produto",
  "stock.movement": "registrou movimentação de estoque",
  "order.created": "criou uma ordem de serviço",
  "order.updated": "atualizou uma ordem de serviço",
  "order.status_changed": "alterou o status de uma ordem",
  "reminder.created": "criou um lembrete",
  "reminder.completed": "concluiu um lembrete",
  "reminder.auto_generated": "gerou lembretes automáticos",
  "notification.read": "leu notificações",
  "subscription.activated": "ativou a assinatura",
  "subscription.suspended": "suspendeu a assinatura",
  "subscription.cancelled": "cancelou a assinatura",
  "subscription.renewed": "renovou a assinatura",
  "payment.registered": "registrou um pagamento",
  "payment.confirmed": "confirmou um pagamento",
  "ai.message": "usou o assistente de IA",
  "ai.conversation_deleted": "excluiu uma conversa",
  "support.ticket_created": "abriu um chamado",
  "admin.company_updated": "administração atualizou uma empresa",
  "admin.user_suspended": "administração suspendeu um usuário",
};

export function actionLabel(action: string): string {
  return labels[action] ?? action.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export const actionTone = (action: string): "neutral" | "success" | "warning" | "danger" | "brand" => {
  if (action.includes("failed") || action.includes("suspended") || action.includes("cancelled")) return "danger";
  if (action.includes("created") || action.includes("confirmed") || action.includes("activated")) return "success";
  if (action.includes("updated") || action.includes("changed") || action.includes("completed")) return "brand";
  if (action.includes("stock") || action.includes("auto_generated")) return "warning";
  return "neutral";
};
