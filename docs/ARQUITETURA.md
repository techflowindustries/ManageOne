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
| Sessão | token aleatório de 32 bytes no cookie `g360_session` (httpOnly, sameSite=lax, secure em produção) |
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
3. `requireActiveSubscription()` — assinatura `ATIVA` e período vigente.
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

## Assinatura Pix

```
Cadastro → AGUARDANDO_PAGAMENTO
   │  cliente gera a cobrança Pix da própria empresa em /assinatura
   ▼
Mercado Pago aprova o pagamento
   │  webhook assinado → consulta autenticada → decideActivation
   ▼
Payment CONFIRMADO + Subscription ATIVA + notificação + auditoria
   │  (mesma transação; replay do aviso não estende o período)
   ▼
ATIVA (30 dias, renovação soma ao período vigente)
   ├─ pagamento não confirmado no vencimento → bloqueio de módulos (redireciona para /assinatura)
   ├─ suspensão manual → SUSPENSA (reativação restaura se o período ainda vale)
   └─ cancelamento → CANCELADA
```

- **Modo automático** (Mercado Pago): `MERCADOPAGO_ACCESS_TOKEN` + `MERCADOPAGO_WEBHOOK_SECRET` definem `PIX_AUTOMATIC_ENABLED`. Cada cobrança tem `external_reference` = id do `Payment`, QR próprio e validade. O webhook em `POST /api/pix/webhook` valida `x-signature`, consulta o pagamento na API do provedor e só libera com status `approved` e valor exato.
- **Idempotência**: `Payment.providerPaymentId` é único e a ativação usa `updateMany` com `status: "PENDENTE"`. Dois avisos iguais não somam dois meses.
- **Fallback**: se o webhook atrasar, "Já paguei — verificar agora" consulta o provedor pelo mesmo caminho. Se o valor divergir ou a cobrança for desconhecida, nada é liberado e o evento fica auditado.
- **Modo manual** (sem credenciais): QR estático de R$ 49,90 definido em `src/lib/config.ts`, conferido por leitor de código de barras, e confirmação em `/admin`. Nenhuma cobrança é simulada.
- O navegador nunca decide pagamento: nem valor, nem status, nem empresa vêm do cliente.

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
- E-mail é opcional: sem SMTP não há simulação de envio.
- Dados legais e canais de suporte vêm de variáveis de ambiente; enquanto vazios, as páginas exibem avisos explícitos.
- O QR Code Pix original precisa ser fornecido pelo proprietário.
