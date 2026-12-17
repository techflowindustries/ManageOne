# Arquitetura — ManageOne

## Visão geral

Aplicação monolítica modular em Next.js (App Router). Toda decisão de acesso e todo cálculo de negócio acontecem no servidor; o navegador só envia formulários.

```
Navegador
  │  formulários (server actions) / GET
  ▼
Next.js (Node)
  ├─ Route groups: (marketing) (auth) (onboarding) (app) (admin) (legal) suporte
  ├─ Guardas: sessão → empresa → assinatura → módulo → perfil
  ├─ Validação Zod → regra de negócio → Prisma (sempre filtrando companyId)
  └─ Serviços: insights, relatórios, notificações, lembretes, IA
        │
        ▼
PostgreSQL (multiempresa, uma única base, isolamento por companyId)
```

## Autenticação e sessão

| Item | Implementação |
| --- | --- |
| Senha | scrypt `N=32768, r=8, p=1`, salt de 16 bytes, hash formato `scrypt$N$r$p$salt$hash` |
| Sessão | token aleatório de 32 bytes no cookie `manageone_session` (httpOnly, sameSite=lax, secure em produção) |
| Banco | tabela `Session` guarda **apenas** `sha256(token)`, validade de 30 dias e `activeCompanyId` |
| Renovação | `lastUsedAt` atualizado na leitura; expiração apaga a sessão |
| Invalidação | logout, troca/redefinição de senha, desativação de membro e suspensão do usuário |
| Força bruta | tabela `RateLimit`: 20 tentativas/IP por 10 min e 8 tentativas/conta por 15 min |
| Recuperação | token de uso único com hash no banco, validade curta; sem SMTP em produção a tela informa que o envio não está habilitado |
| Auditoria | `AuditLog` registra login, cadastro, confirmação de pagamento e ações sensíveis |

Nunca há campo de perfil vindo do formulário para decidir permissão. O papel e os módulos são lidos de `Membership` no banco a cada requisição (`getSession` é memoizado por requisição com `cache` do React).

## Camadas de autorização

1. `requireUser()` — sessão válida e usuário ativo.
2. `requireMembership()` — usuário vinculado a uma empresa ativa.
3. `requireActiveSubscription()` — assinatura `ATIVA` e `hasActiveAccess(subscription, now, SUBSCRIPTION_GRACE_DAYS)` (período vigente ou dentro da carência). O shell, a tela `/assinatura` e a tela admin da empresa usam `hasActiveAccess`; a unificação em `hasModuleAccess` está proposta na PR #24 (aberta).
4. `requireModule(key)` — módulo habilitado na empresa e liberado para o perfil.
5. `requireManager()` — ações de gestão (equipe, configurações, aprovar/recusar orçamento, reabrir/cancelar ordem).

Matriz de permissões:

| Recurso | PROPRIETARIO | ADMINISTRADOR | FUNCIONARIO |
| --- | --- | --- | --- |
| Módulos liberados pela empresa | todos | todos | apenas os marcados em `moduleAccess` |
| Configurações da empresa | sim | sim | não (somente o próprio perfil) |
| Criar/alterar funcionários | sim | sim | não |
| Criar/alterar administradores | sim | **não** | não |
| Redefinir senha de funcionário | sim | sim | não |
| Redefinir senha do proprietário | não (só ele, em Configurações) | não | não |
| Alterar o próprio acesso pela equipe | não | não | não |
| Aprovar/recusar orçamento | sim | sim | não |
| Reabrir/cancelar ordem | sim | sim | não |
| Painel global `/admin` | somente `isPlatformAdmin` | — | — |

A regra de equipe vive em `canManageMember`/`canAssignRole` (`src/lib/permissions.ts`) e é aplicada nas ações do servidor, não só na interface: um administrador não pode redefinir a senha do proprietário nem criar outro administrador. O proprietário não pode ser editado, desativado ou ter o papel alterado pela tela de equipe.

## Modelo de dados (Prisma / PostgreSQL)

| Modelo | Função | Índices/restrições relevantes |
| --- | --- | --- |
| `User` | conta da pessoa (pode ter várias empresas) | `email` único, `status` |
| `Session` | sessão opaca | `tokenHash` único, `expiresAt` |
| `PasswordResetToken` | recuperação de senha | `tokenHash` único, `expiresAt` |
| `RateLimit` | janela de tentativas | PK `key` |
| `Company` | empresa (tenant) | `name`, `createdAt` |
| `Membership` | vínculo usuário↔empresa + papel + módulos | único `(userId, companyId)` |
| `CompanySettings` | preferências (estoque negativo, limite de IA, onboarding) | único por empresa |
| `CompanyModule` | módulos habilitados | único `(companyId, key)` |
| `Customer` | clientes | `(companyId, name)`, `(companyId, phone)`, `lastInteractionAt` |
| `Service` | serviços com duração e preço | `(companyId, active)` |
| `Appointment` | agenda | `(companyId, startsAt)`, `(companyId, status)`, `(employeeId, startsAt)` |
| `Quote` / `QuoteItem` | orçamentos e itens | único `(companyId, number)` |
| `Category` / `Product` / `StockMovement` | estoque e histórico | único `(companyId, name)`, `(companyId, code)` |
| `WorkOrder` / `WorkOrderItem` | ordens de serviço | único `(companyId, number)` |
| `Reminder` | lembretes (inclusive automáticos) | único `(companyId, sourceKey)` para idempotência |
| `Notification` | avisos por empresa/usuário | `(companyId, readAt)` |
| `Subscription` / `Payment` | assinatura e pagamentos Pix | único por empresa; histórico de pagamentos |
| `AiConversation` / `AiMessage` / `AiUsage` | histórico e consumo mensal | único `(companyId, period)` |
| `AuditLog` | trilha de auditoria | `(companyId, createdAt)`, `action` |
| `SupportTicket` / `DataRequest` | suporte e LGPD | status e data |

Convenções:

- **Dinheiro em centavos (`Int`)**. Nunca `Float`. Entrada `"1.234,56"` é convertida por `parseCents`.
- **Datas em UTC**; exibição e agrupamento sempre em `America/Sao_Paulo`. Conversão de formulário com `zonedDateTimeToUtc`.
- Quantidades fracionadas usam `Decimal(12,2)`.
- Números de orçamento/ordem são sequenciais por empresa (`max(number)+1` dentro de transação/consulta filtrada).

## Módulos

| Módulo | Rota | Principais tabelas |
| --- | --- | --- |
| Agenda | `/agenda` | `Appointment`, `Service`, `Customer` |
| Clientes | `/clientes` | `Customer`, histórico de contato |
| Orçamento | `/orcamentos` | `Quote`, `QuoteItem` |
| Estoque | `/estoque` | `Product`, `Category`, `StockMovement` |
| Ordens de Serviço | `/ordens` | `WorkOrder`, `WorkOrderItem` |
| Relatórios | `/relatorios` | consultas agregadas + CSV |
| ManageOne IA | `/ia` | `AiConversation`, `AiMessage`, `AiUsage` |
| Rotina | `/lembretes`, `/notificacoes` | `Reminder`, `Notification` |

### Regras transversais

- **Agenda**: conflito de horário detectado no servidor; lembretes automáticos via `sourceKey` idempotente; mudança de status registra auditoria.
- **Estoque**: saída respeita `allowNegativeStock`; ao cruzar o mínimo é criado um lembrete idempotente e uma notificação.
- **Orçamentos**: totais recalculados no servidor (nunca confiar no cliente); orçamento aprovado não pode ser editado; transições de status em lista permitida.
- **Ordens**: atribuição gera notificação; prazo vencido é destacado; somente gestor reabre/cancela.
- **Relatórios**: período calculado no fuso local; exportação CSV escapa aspas, separador e fórmulas, e é registrada em auditoria.

## Assinatura

```
Cadastro → AGUARDANDO_PAGAMENTO
   │  cliente escolhe o modo: Pix (via Mercado Pago) ou cartão recorrente
   ▼
Mercado Pago confirma o pagamento (consulta autenticada à API)
   │  webhook assinado / "verificar agora" / conciliação agendada
   ▼
Payment CONFIRMADO + Subscription ATIVA + notificação + auditoria
   │  renovação soma 1 mês (addMonthsClamped), nunca 30 dias corridos
   ▼
ATIVA
   ├─ sem pagamento no vencimento → tolerância de SUBSCRIPTION_GRACE_DAYS → bloqueio de módulos
   ├─ cartão recorrente → cobra sozinho; cancelar preserva o período já pago
   ├─ suspensão manual no admin → SUSPENSA (reativa só com período válido)
   └─ cancelamento → CANCELADA
```

- **Um modo por empresa** (`BillingMode`): `PIX_MANUAL` (nome interno legado do modo Pix via Mercado Pago) ou `CARD_RECURRING`. Com recorrência autorizada, gerar Pix fica bloqueado para não cobrar duas vezes.
- **Sem confirmação manual**: pagamentos são confirmados exclusivamente pelo Mercado Pago (webhook assinado, consulta "verificar agora" ou conciliação). O admin não registra nem confirma pagamentos manualmente.
- **Nada de confiar no navegador ou no corpo do webhook**: valor, empresa e status vêm do banco e de uma consulta autenticada ao provedor.
- **Idempotência**: `Payment.providerPaymentId/providerOrderId/providerAuthorizedPaymentId` são únicos, a ativação usa `updateMany` com `status: "PENDENTE"` e `WebhookEvent.dedupeKey` descarta reenvios.

## Pagamentos — Mercado Pago

A integração está **implementada e desligada por padrão**: as flags `MERCADOPAGO_*_ENABLED` ausentes valem `false` e, sem `MERCADOPAGO_ENV` válido, nenhuma cobrança é criada. Não há fallback manual: enquanto a integração estiver desligada, a tela informa que o pagamento está indisponível. A aplicação das migrações depende do ambiente — confira `npx prisma migrate status` antes de qualquer deploy que use os campos novos. Detalhes operacionais em [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) e pendências humanas/bloqueios atuais em [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md).

| Arquivo | Papel |
| --- | --- |
| `src/lib/payments/mercadopago/client.ts` | HTTP base: Bearer, timeout, `X-Idempotency-Key`, erros normalizados. O token nunca sai daqui. |
| `src/lib/payments/mercadopago/orders.ts` | `createPixOrder`, `createCardOrder` (parcelas fixadas em 1) e `getOrder`. |
| `src/lib/payments/mercadopago/preapprovals.ts` | `createPreapproval` (chave de idempotência estável), `getPreapproval`, `updatePreapprovalStatus`, cobranças autorizadas e busca. |
| `src/lib/payments/mercadopago/payments.ts` | `getPayment`: status do pagamento subjacente, a única fonte de verdade da recorrência. |
| `src/lib/payments/activate.ts` | Serviço central: único lugar que estende o período (mensal) e grava o estado do provedor. |
| `src/lib/payments/subscriptions.ts` | Criar/cancelar/sincronizar a recorrência e aplicar cobranças autorizadas. |
| `src/lib/payments/webhook-processor.ts` | Processa cada tópico após a consulta autenticada. |
| `src/lib/payments/status.ts` | Mapeamento puro (`processed` → pago, `action_required` → pendente etc.) e decisões de ativação. |
| `src/lib/payments/billing-rules.ts` | Tolerância de acesso, exclusividade de modo e próxima cobrança. |
| `src/lib/payments/webhook-events.ts` + store | Tópicos normalizados e deduplicação em `WebhookEvent`. |
| `src/app/api/webhooks/mercadopago/route.ts` | Webhook unificado (HMAC + dedupe + consulta). |
| `src/app/api/cron/payments/route.ts` | Conciliação protegida por `CRON_SECRET`. |
| `src/app/(app)/assinatura/` | Tela do cliente: abas Pix/cartão, cancelamento, histórico. |
| `src/app/(admin)/admin/empresas/[id]/` | Provedor, eventos de webhook e cancelamento pelo suporte. |

Regras que valem para os dois produtos:

- **Webhook é aviso, não prova**: o handler valida `x-signature`, consulta o recurso autenticado e confere referência, moeda e valor exato. `refunded`/`charged_back` apenas sinalizam para análise.
- **`authorized_payment.status = processed` não significa pago**: a ativação recorrente exige `preapproval` autorizada e pagamento subjacente `approved`.
- **Parâmetros de cobrança vêm do banco**: valor da `Subscription.amountCents`, parcelas `1` impostas no servidor, e-mail e referência nunca do corpo da notificação.
- **Cartão não passa pelo servidor**: o número e o CVV são digitados em iframes do MercadoPago.js; chegam apenas o token de uso único, a bandeira e os 4 últimos dígitos.


## IA

- `buildSnapshot(companyId)` monta um resumo estritamente do banco: indicadores, orçamentos abertos, próximos agendamentos, serviços, estoque baixo, insights determinísticos e uso do mês.
- O prompt de sistema proíbe inventar dados e proíbe executar alterações. A IA é somente leitura.
- A chamada usa endpoint compatível com OpenAI (`/chat/completions`), com timeout configurável; a chave existe apenas no servidor.
- Consumo por empresa/mês em `AiUsage`, limite em `CompanySettings.aiMonthlyLimit`. `computeAiUsage` é puro e testado.
- Sem `AI_API_KEY`/`AI_BASE_URL`/`AI_MODEL`, a interface mostra **“IA não ativada”** e o restante do sistema funciona normalmente.

## Rotas e grupos

| Grupo | Exemplos | Proteção |
| --- | --- | --- |
| `(marketing)` | `/`, `/precos` | pública |
| `(auth)` | `/login`, `/cadastro`, `/recuperar-senha` | pública (redireciona se logado) |
| `(onboarding)` | `/onboarding` | sessão sem onboarding concluído |
| `(app)` | `/painel`, módulos | sessão + empresa + assinatura + módulo |
| `(admin)` | `/admin`, `/admin/empresas/[id]` | `isPlatformAdmin` |
| `(legal)` | `/termos`, `/privacidade`, `/cancelamento`, `/dados` | pública |
| `suporte` | `/suporte` | sessão + empresa |

## Decisões e limites conhecidos

- PostgreSQL local via `embedded-postgres` para não exigir Docker nem serviço pago; em produção, usar um PostgreSQL gerenciado.
- E-mail é opcional: sem SMTP **e sem caixa Gmail central conectada** (OAuth em `/admin/email`) não há simulação de envio.
- Dados legais e canais de suporte vêm de variáveis de ambiente; enquanto vazios, as páginas exibem avisos explícitos.
- O QR Code Pix original precisa ser fornecido pelo proprietário.
