# Pagamentos — Mercado Pago

Guia operacional da cobrança do ManageOne: Pix pela **Orders API**, cartão
recorrente pela **API de Assinaturas**, webhooks e conciliação.

> **Estado atual:** a integração está implementada e **desligada por padrão**.
> As flags `MERCADOPAGO_*_ENABLED` ausentes valem `false` e, sem
> `MERCADOPAGO_ENV` válido, nenhuma cobrança é criada. Não há cobrança nem
> confirmação manual: a tela oferece apenas Pix via Orders API e cartão
> recorrente e, com as flags desligadas, informa indisponibilidade.
>
> A aplicação das migrações depende do ambiente: antes de qualquer deploy que
> use os campos novos, rode `npx prisma migrate status` no banco alvo e aplique
> o que estiver pendente. Nada aqui autoriza deploy ou cobrança real: siga a
> seção [Ativação segura](#ativação-segura). Pendências humanas e bloqueios
> atuais: [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md)
> (OP-06, OP-17).

## 1. Dois modos por empresa

`Subscription.billingMode` guarda a forma de cobrança vigente e é **exclusiva**:

| Modo | Significado | Como cobra |
| --- | --- | --- |
| `PIX_MANUAL` | Nome interno legado do modo Pix (via Mercado Pago) | Pix gerado no mês, pago por QR/copia-e-cola |
| `CARD_RECURRING` | Cliente aderiu ao cartão | Mercado Pago cobra sozinho, a cada mês |

Regras aplicadas em `src/lib/payments/billing-rules.ts`:

- `canStartPix`: só gera Pix quando **não** existe recorrência autorizada. Evita
  cobrar a mesma mensalidade duas vezes.
- `canStartRecurring`: só cadastra cartão quando não há outra recorrência ativa.
- `hasActiveAccess`: bloqueia `CANCELADA`/`SUSPENSA` e exige período não
  vencido, com tolerância opcional de `SUBSCRIPTION_GRACE_DAYS` (0–30). `0`
  mantém o comportamento histórico: bloqueia exatamente no vencimento.
- `requireActiveSubscription` (`src/lib/auth/session.ts`) exige
  `status === "ATIVA"` **e** `hasActiveAccess(subscription, now, graceDays)`.
  O shell, a tela `/assinatura` e a tela admin da empresa usam
  `hasActiveAccess` diretamente. A regra unificada `hasModuleAccess` continua
  proposta na PR #24 (aberta, ainda não presente na `main`).
- `isRecurringActive`: exige `billingMode = CARD_RECURRING`,
  `providerPreapprovalId` e `providerStatus = authorized`.

Para trocar de cartão para Pix, cancele a recorrência: o acesso segue até o fim
do período pago e, após o cancelamento, a aba Pix fica liberada para gerar uma
nova cobrança. Não há mais troca automática de modo nem retorno ao pagamento
manual.

## 2. Fluxo Pix (Orders API)

```
Cliente em /assinatura → aba "Pix"
   │  createPixOrderAction
   ▼
Payment PENDENTE (provider = mercadopago)
   │  POST /v1/orders  (type=online, payment_method pix/bank_transfer)
   ▼
QR Code + copia-e-cola salvos no Payment
   │  webhook "order" OU "Já paguei — verificar agora"
   ▼
GET /v1/orders/{id} autenticado → status.ts decide
   │  processed → ativação idempotente
   ▼
Payment CONFIRMADO + Subscription ATIVA + notificação + auditoria
```

- O QR é reaproveitado enquanto estiver válido: `createPixOrderAction` procura
  uma cobrança `PENDENTE` com `pixExpiresAt` no futuro antes de criar outra.
- `providerOrderId` é **único** no banco; repetir a criação não duplica a order.
- A Orders API **não aceita `notification_url` no corpo** — o webhook é
  configurado no painel da aplicação (tópico `order`/`orders`).
- O Pix pede validade de **60 minutos** (`PT60M`) no nível da transação — o
  provedor exige no mínimo 30 min; 60 min evita nascer no limite mínimo. A
  validade real devolvida pelo provedor (`date_of_expiration`) prevalece.
- O painel Pix carrega o `security.js` do Mercado Pago e envia o Device ID
  (`window.MP_DEVICE_SESSION_ID`) como header `X-Meli-Session-Id` na criação
  da order. Sem o script, a cobrança segue normalmente sem o header.
- Status mapeados em `src/lib/payments/status.ts`:

| Status do provedor | Estado interno |
| --- | --- |
| `processed` | pago |
| `action_required`, `processing`, `created` | pendente |
| `failed`, `canceled` | recusado |
| `refunded`, `charged_back` | em análise (não libera) |

- O cron marca como `RECUSADO` a order pendente vencida há mais de 2 horas,
  liberando o cliente para gerar uma nova cobrança.

## 3. Fluxo cartão recorrente (Assinaturas)

```
Cliente em /assinatura → aba "Cartão de crédito"
   │  MercadoPago.js v2 (CardForm) tokeniza número/validade/CVV em iframes
   ▼
Server Action recebe apenas: token, bandeira, últimos 4
   │  startRecurringSubscription
   ▼
POST /preapproval  (status=authorized, frequency 1 month, BRL)
   │  grava providerPreapprovalId, providerStatus, bandeira, últimos 4
   ▼
Mercado Pago cobra o cartão todo mês
   │  webhook subscription_authorized_payment
   ▼
GET /authorized_payments/{id} → GET /v1/payments/{payment_id}
   │  exige preapproval authorized + pagamento approved + valor exato + BRL
   ▼
Payment CONFIRMADO + período renovado em 1 mês
```

Decisões que não podem ser afrouxadas:

- **`authorized_payment.status = processed` não significa pago.** A cobrança
  pode estar vencida, estornada ou contestada. Quem libera acesso é o status do
  pagamento subjacente (`/v1/payments/{id}`).
- **Valor e moeda são conferidos** com `Subscription.amountCents` e `BRL`.
  Divergência não ativa nada; o evento fica auditado.
- **Nada de cartão no servidor**: não há coluna para PAN, CVV ou token. O token
  do CardForm é de uso único, vale 7 dias e não é persistido.
- **Identificadores de dispositivo**: o formulário carrega
  `https://www.mercadopago.com/v2/security.js` (atributo `view="checkout"`) e
  envia `window.MP_DEVICE_SESSION_ID` e
  `window.MELI_SESSION_ID.meli_session_id` como os headers `X-Meli-Session-Id`
  e `X-Device-Session-Id` no `POST /preapproval` — recomendação oficial para
  aprovação/antifraude de Assinaturas. São opcionais, validados por formato
  (`[A-Za-z0-9._:-]{8,200}`) e nunca gravados em log. Se o script for bloqueado,
  a assinatura é criada sem os headers.
- **Recusa de validação do cartão (`CC_VAL_433`, HTTP 400)**: o provedor não
  detalha o motivo (dado incorreto, recusa do emissor ou antifraude). A tela
  orienta revisar os dados do cartão, tentar novamente (o CardForm gera novo
  token a cada envio) e, se persistir, usar outro cartão ou falar com o suporte.
  O log `[billing] falha ao criar assinatura` registra status, código, mensagem
  do provedor, `x-request-id` e se os headers de dispositivo foram enviados
  (nunca os valores nem o token).
- **Sem parcelamento**: a cobrança recorrente é sempre à vista (fatura cheia).
- **Débito não é oferecido** como recorrência: Assinaturas só opera crédito.

### Cancelamento

`cancelRecurringSubscription` (cliente ou suporte):

1. `PUT /preapproval/{id}` com `status=cancelled` — irreversível no provedor.
2. `providerStatus = cancelled`, `cancelAtPeriodEnd = true`, `nextChargeAt = null`.
3. O acesso continua até `currentPeriodEnd`. A assinatura só vira `CANCELADA`
   quando o período já venceu (`shouldCancelImmediately`).

Reenviar o cancelamento é seguro: com `providerStatus = cancelled` o provedor
não é chamado de novo.

**Gate de ambiente (R5).** `startRecurringSubscription`,
`cancelRecurringSubscription`, `syncPreapproval`, `applyAuthorizedPayment` e
`reconcileRecurringSubscription` só chamam o provedor quando
`MERCADOPAGO_BILLING_READY` é `true` (ambiente declarado + credenciais + não ser
Preview com credencial de produção). Sem isso, as ações de cancelar/sincronizar
respondem que a cobrança automática está indisponível e **não** consultam nem
alteram o provedor; o cron responde `503` (seção 5). As Server Actions do
cliente e do suporte fazem o mesmo pré-bloqueio antes de chamar o serviço.

**Assinatura simulada da Preview (`preview_sim_*`, R7).** O simulador local da
Preview grava `providerPreapprovalId` com o prefixo `preview_sim_` (helper
`src/lib/payments/preview-simulation.ts`). Esse id nunca existe no Mercado Pago.
Qualquer operação com ele age localmente ou ignora, **sem montar URL no
provedor**:

- cancelar: não chama `PUT /preapproval/{id}`; mantém a regra de acesso até o fim
  do período pago simulado e audita `subscription.preview_simulation_cancelled`
  (ou `_by_admin`);
- sincronizar: devolve o espelho local (`simulated: true`), sem `GET`;
- conciliar: devolve `checked: 0` sem consultar `preapproval` nem
  `authorized_payments`;
- webhook: `subscription_preapproval`, `subscription_authorized_payment` e o
  caminho de recorrência do tópico `payment` retornam
  `preview_simulation_ignorada`.

### Renovação mensal

`activatePayment` é o **único** lugar que estende período, e usa
`nextMonthlyPeriodEnd` / `addMonthsClamped`:

- preserva o dia do vencimento (12/01 → 12/02);
- ajusta fim de mês em vez de transbordar (31/01 → 28/02, nunca 03/03);
- se o período já venceu, parte de hoje;
- em UTC, consistente com o banco.

Replay de webhook, clique duplo e retry do cron não somam meses: a ativação
usa `updateMany` com `status: "PENDENTE"` e os ids do provedor são únicos.

## 4. Webhooks

Endpoint único: `POST /api/webhooks/mercadopago` (Node runtime).

Ordem de defesa (código em `src/app/api/webhooks/mercadopago/route.ts`):

1. **Sem `MERCADOPAGO_WEBHOOK_SECRET`** → `503 {"ok":false,"reason":"webhook_nao_configurado"}`
   (nunca fica aberto por omissão); não grava `WebhookEvent`.
2. Tipo/tópico fora do escopo (`merchant_order`, `subscription_preapproval_plan`
   etc.) → `200 {"ok":true,"ignored":"topico"}` para o provedor parar de
   reenviar; tópico aceito sem `data.id` → `400 {"ok":false,"reason":"sem_data_id"}`;
   nenhum dos dois grava `WebhookEvent`.
3. `x-signature` (HMAC-SHA256, manifesto `id:<data.id>;request-id:...;ts:...;`)
   → inválida responde `401 {"ok":false,"reason":"assinatura_invalida"}` e
   registra `[mp/webhook] assinatura rejeitada <motivo>` no log. Aceita `ts` em
   segundos ou milissegundos e `data.id` minusculizado.
4. **Todas as flags efetivas desligadas** → `200 {"ok":true,"ignored":"integracao_desativada"}`
   **sem gravar `WebhookEvent`**; o log registra
   `[mp/webhook] notificação ignorada: integração desativada <tópico>`.
5. Deduplicação em `WebhookEvent.dedupeKey` (tópico + recurso + evento/ação).
   Repetido → `200 {"ok":true,"duplicate":true}`. Falha ao registrar →
   `500 {"ok":false,"reason":"falha_registro"}`.
6. **Consulta autenticada** ao recurso. O corpo da notificação é só um aviso.
7. Falha do provedor:
   - `404` (recurso inexistente) é definitivo: marca `recurso_nao_encontrado` e
     responde `200 {"ok":true,"ignored":"recurso_nao_encontrado"}`;
   - transitória (rede, `status` nulo ou `>= 500`) → `502 {"ok":false,"reason":"provedor_indisponivel"}`,
     sem `processedAt`, para o reenvio (a cada ~15 min) ou o cron tentar de novo;
   - permanente (4xx diferente de 404) → `500 {"ok":false,"reason":"falha_processamento"}`,
     sem `processedAt`;
   - nos dois últimos casos grava `AuditLog` `payment.webhook_failed`
     (`entity: WebhookEvent`, metadados `topic`, `resourceId`, `transient`,
     `status`) e loga `[mp/webhook] falha ao processar <tópico> <mensagem>`.

Tópicos aceitos e o que cada um processa (após consulta autenticada):

| Tópico | Recurso consultado | Efeito |
| --- | --- | --- |
| `order` / `orders` | `GET /v1/orders/{id}` | localiza o `Payment` por `providerOrderId` ou `externalReference`; pendente/recusado/em análise registra o estado; pago com valor, moeda BRL e parcelas à vista ativa via `activatePayment` (idempotente, `reviveRejected: true`) |
| `payment` / `payments` | `GET /v1/payments/{id}` | (1) cobrança avulsa por `providerPaymentId`; (2) order ainda sem o id do pagamento, por `externalReference` + `providerOrderId`; (3) recorrência quando não há cobrança local: usa `external_reference` como `companyId`, busca `searchAuthorizedPayments(providerPreapprovalId)`, exige pagamento `approved` e aplica `applyAuthorizedPayment` |
| `subscription_preapproval` | `GET /preapproval/{id}` | espelha `providerStatus` e `nextChargeAt`; cancelada preserva o acesso até o fim do período pago; **nunca ativa acesso** |
| `subscription_authorized_payment` | `GET /authorized_payments/{id}` → `GET /preapproval/{id}` → `/v1/payments/{payment_id}` | aplica a cobrança recorrente via `applyAuthorizedPayment` (preapproval ativa + pagamento subjacente `approved` + valor exato em BRL) |

Assinaturas `preview_sim_*` nunca são enviadas como identificador de recurso ao Mercado Pago. Há uma distinção importante nos webhooks: em `subscription_preapproval`, o próprio `resourceId` é o identificador da preapproval e o prefixo pode ser reconhecido antes da consulta. Já em `subscription_authorized_payment` e no caminho de recorrência do tópico `payment`, o handler precisa primeiro consultar o recurso da notificação (`GET /authorized_payments/{id}` ou `GET /v1/payments/{id}`) para descobrir a assinatura vinculada. Depois que encontra a assinatura local com `preview_sim_*`, interrompe o fluxo: não consulta a preapproval, não pesquisa outras cobranças e não aplica pagamento. Portanto, nesses dois tópicos pode existir uma consulta GET inicial ao recurso notificado; o que nunca ocorre é enviar o ID `preview_sim_*` ao provedor ou executar uma operação financeira sobre a simulação.

**Eventos do painel que processam os três grupos habilitados:**

| Recurso no painel | Tópico(s) interno(s) |
| --- | --- |
| **Order (Mercado Pago)** | `order` (o painel pode enviar `orders`) |
| **Pagamentos** | `payment` (cobre order avulsa e recorrência pelo pagamento subjacente) |
| **Planos e assinaturas** | `subscription_preapproval` e `subscription_authorized_payment`; `subscription_preapproval_plan` (evento de plano) não é processado e cai em `200 ignored: "topico"` |

### Diagnóstico: histórico de webhooks vazio

É necessário separar **dois históricos diferentes**:

1. **Painel do Mercado Pago — entregas enviadas pelo provedor.** Esse painel registra as notificações que o Mercado Pago disparou e o resultado HTTP da tentativa de entrega. A ausência de entregas nesse painel **não é explicada pelas flags do Manage One**: as flags são avaliadas somente depois que a requisição chega à aplicação. Se o endpoint receber uma notificação com HMAC válida e todas as flags efetivas desligadas, responderá `200 ignored: "integracao_desativada"`; essa tentativa ainda deve aparecer no painel do Mercado Pago com o resultado da entrega.
2. **Banco do Manage One — linhas em `WebhookEvent`.** A ausência de registros locais pode ser esperada quando a rota rejeita a assinatura, ignora um tópico não suportado ou recebe uma notificação com todas as flags efetivas desligadas. Nesses casos, a resposta HTTP e os logs da Vercel ajudam a identificar o motivo; nem todo caminho cria `WebhookEvent`.

**Se o painel do Mercado Pago não mostra nenhuma entrega**, verifique nesta ordem:

1. Se está selecionada a **aplicação correta** no Mercado Pago Developers e o ambiente correspondente (teste ou produção).
2. Se a URL cadastrada e salva é a do ambiente esperado, terminando em `/api/webhooks/mercadopago`; não confunda URL de Preview com Production.
3. Se os tópicos necessários estão habilitados e a configuração foi salva.
4. Se houve um evento que realmente deveria gerar notificação nesse ambiente. Uma configuração cadastrada, por si só, não gera entregas.
5. Use a ferramenta de **simulação/reenvio** do próprio painel, se disponível, e confira o resultado HTTP exibido pelo Mercado Pago. A simulação verifica conectividade/entrega, mas não comprova um pagamento real nem todo o fluxo financeiro.
6. Se houve tentativa, compare o horário e o resultado no painel com os logs da Vercel para a rota `POST /api/webhooks/mercadopago`.

**Para ausência de linhas locais em `WebhookEvent`**, confira os logs da Vercel:

- `notificação ignorada: integração desativada`: a requisição chegou, mas as flags efetivas estavam desligadas; resposta `200`.
- `assinatura rejeitada`: HMAC inválida; resposta `401`.
- `webhook_nao_configurado`: segredo ausente; resposta `503`.
- `topico`: tópico não suportado; resposta `200 ignored`.
- Falha transitória/permanente de processamento: confira `AuditLog` e o status HTTP documentado acima.

Nunca conclua que a ausência de entregas no painel externo foi causada por flags locais. Nunca copie payload completo ou segredos para issues, prints ou logs.
`GET /api/webhooks/mercadopago` é apenas um teste de disponibilidade: responde
`{"ok":true}`, **sem** revelar credencial, ambiente ou configuração. O
`/api/health` também é mínimo e público (`{"status":"ok"}` ou
`{"status":"degraded"}`); ele não expõe flags nem variáveis.

### Como configurar no painel (exato)

O cadastro é **por aplicação**, em **Suas integrações → sua aplicação →
Webhooks**. A URL de teste e a de produção são separadas: cadastre cada uma na
aplicação correspondente, nunca a mesma conta para os dois ambientes.

- **URL de teste**: `https://<url-de-preview-ou-tunel>/api/webhooks/mercadopago`
- **URL de produção**: `https://<domínio-real>/api/webhooks/mercadopago`

Tópicos a marcar **na mesma URL** (um único endpoint trata todos):

| Recurso no painel | Tópico interno | Para que serve |
| --- | --- | --- |
| **Order (Mercado Pago)** | `order` (`orders`) | Pix/cartão avulso pela Orders API |
| **Pagamentos** | `payment` | pagamento subjacente: order avulsa e recorrência |
| **Planos e assinaturas** | `subscription_preapproval` + `subscription_authorized_payment` | estado da assinatura recorrente e cada mensalidade cobrada no cartão |

Se o painel enviar `subscription_preapproval_plan` (evento de plano), o handler
responde `200 {"ok":true,"ignored":"topico"}` sem processar — é um tópico fora do
escopo desta integração.

Depois de salvar, o painel mostra uma **chave secreta** da assinatura do
webhook. Copie exatamente para `MERCADOPAGO_WEBHOOK_SECRET` da aplicação; é ela
que valida o `x-signature` (sem ela o endpoint responde `503`). O Mercado Pago
mostra um aviso de "Webhook não configurado" se você só colar a URL e não
salvar a chave — salvar a chave é obrigatório.

> **Assinaturas:** a documentação do provedor é contraditória. A referência do
> `POST /preapproval` não lista `notification_url`, mas a página de notificações
> diz que Assinaturas não usam a configuração do painel. Por isso o campo é
> **opt-in**: deixe `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL=false` até o
> sandbox mostrar se os eventos chegam pelo painel. Se não chegarem, ligue a
> flag; ela envia `notification_url=<APP_URL>/api/webhooks/mercadopago` no
> corpo da preapproval. Valide no sandbox antes de produção.

**Como validar que o webhook chegou** (sem abrir nada para a internet):

1. Confirme que a migração está aplicada (`npx prisma migrate status`), que
   `MERCADOPAGO_WEBHOOK_SECRET` está no escopo certo (`npx vercel env ls`) e que
   a tela `/assinatura` mostra as abas/avisos esperados para as flags ligadas.
2. Teste o endpoint: `GET /api/webhooks/mercadopago` → `{"ok":true}`; `POST`
   sem `x-signature` válida → `401`; com o segredo ausente → `503`; com
   assinatura válida e todas as flags desligadas → `200 {"ok":true,"ignored":"integracao_desativada"}`
   (sem `WebhookEvent`; o log mostra
   `[mp/webhook] notificação ignorada: integração desativada`).
3. Gere uma cobrança de teste (Pix de teste ou cartão de teste) e confira o
   `AuditLog`/`WebhookEvent` correspondente. Lembre que só há `WebhookEvent` se
   pelo menos uma flag **efetiva** estiver ligada.
4. O painel tem o botão de **reenviar** notificações; use-o para testar a
   assinatura HMAC depois de ajustar o secret. Se o histórico continuar vazio,
   siga o diagnóstico “não há entregas no histórico de webhooks” acima antes de
   concluir falha de entrega.

## 5. Conciliação agendada

`GET /api/cron/payments`, protegida por `CRON_SECRET` (Bearer ou
`x-cron-secret`). Sem o segredo configurado → `503`; segredo errado → `401`.

Gate de ambiente (R5) — aplicado antes de qualquer consulta ao banco ou ao
provedor:

| Situação | Resposta | Efeito |
| --- | --- | --- |
| `CRON_SECRET` ausente | `503 {"ok":false,"reason":"cron_nao_configurado"}` | nada |
| segredo ausente/errado no header | `401 {"ok":false,"reason":"nao_autorizado"}` | nada |
| Preview Deployment (`VERCEL_ENV=preview`) | `200 {"ok":true,"skipped":"preview","checkedAt":"..."}` | nada (nem banco, nem provedor, nem auditoria) |
| sem `MERCADOPAGO_BILLING_READY` | `503 {"ok":false,"reason":"integracao_indisponivel"}` | nada; log `[cron/payments] execução bloqueada: integração indisponível neste ambiente` |
| flags efetivas de recorrência e Pix desligadas | `200 {"ok":true,"skipped":"integracao_desativada","checkedAt":"..."}` | nada; log `[cron/payments] execução ignorada integracao_desativada` |

Em ambiente apto (Produção ou local com `MERCADOPAGO_ENV` válido e credenciais),
o que ela faz, a cada execução:

1. **Só se `MP_CARD_RECURRING_ENABLED`**: percorre até 50 assinaturas
   `CARD_RECURRING` com `providerPreapprovalId` (excluindo `preview_sim_*`,
   também ignorado no loop), consulta a preapproval + as `authorized_payments` e
   aplica as cobranças aprovadas (recupera webhook perdido).
2. **Só se `MP_PIX_ORDERS_ENABLED`**: percorre até 50 orders Pix
   `PENDENTE`/`RECUSADO` recentes com cursor persistente e aplica a mesma decisão
   do webhook.
3. Marca como `RECUSADO` a order vencida há mais de 2h sem pagamento.
4. Registra um `AuditLog` (`payments.reconciliation_run`, `entity: Payment`) com
   `metadata: { recurring: { checked, activated, errors }, pix: { checked, activated, expired, errors }, at }`.
5. Responde `200 {"ok":true,"recurring":{...},"pix":{...},"checkedAt":"..."}`.
   Erro em um item é contado em `errors` e logado
   (`[cron/payments] falha na recorrência <id> ...` ou
   `[cron/payments] falha na order <id> ...`), sem derrubar o restante.

### Por que o cron não cobra duas vezes

A rota **não cria cobrança**: ela só **consulta** o provedor e concilia o que já
existe. Toda ativação é idempotente (a mensalidade só é aplicada uma vez por
ciclo — `Payment` + período já pago são verificados antes de estender). Rodar a
mesma hora duas vezes, ou o webhook e o cron ao mesmo tempo, não soma período
nem gera cobrança duplicada. Se precisar de garantia extra contra concorrência,
rode o agendador a cada hora e evite disparar manualmente em paralelo.

### Limitações conhecidas da conciliação (auditadas em 16/12/2026)

- **Cadência diária no Hobby:** o cron nativo do `vercel.json` roda uma vez ao
  dia (`0 6 * * *`, UTC). Uma falha de conciliação pode levar até ~24 h para
  ser corrigida; para conciliar de hora em hora é necessário o agendador
  externo descrito acima (decisão humana, OP-03).
- **Cursor Pix:** o cursor persistente (`PaymentReconciliationCursor`) usa
  keyset `(createdAt, id)`, lote de até 50 e `updateMany` compare-and-set; o
  cursor **só avança depois de o lote ser concluído**. Falha no meio do lote
  faz o próximo ciclo reprocessar a partir do mesmo ponto (idempotente, sem
  duplicar período).
- **Recorrência sem paginação persistente:** cada execução percorre até 50
  assinaturas `CARD_RECURRING` por `updatedAt asc`; não há cursor nem
  paginação entre execuções para essa varredura.
- **Sem lock global:** duas execuções simultâneas (ex.: cron + disparo manual)
  podem consultar o provedor em paralelo; a ativação idempotente impede
  extensão dupla de período, mas não impede leituras duplicadas.
- **Expiração de Pix:** orders `PENDENTE` vencidas (`pixExpiresAt + 2 h < now`)
  são marcadas `RECUSADO` quando `processWebhook` retorna `pedido_pending` ou
  `pedido_unknown`. Resultados como `pedido_review` ou `ignorado_*` não expiram
  automaticamente (exigem conferência).
- **Data de pagamento em Orders:** a Orders API não expõe data de aprovação;
  `processOrder` grava `paidAt` com o instante do processamento. O vencimento é
  calculado por `now` na ativação, e a recorrência usa `date_approved` de
  `/v1/payments/{id}`.
- **Cobertura:** a rota está coberta com mocks em
  `tests/payments-cron-route.test.ts` (auth por `CRON_SECRET`/`x-cron-secret`,
  gate R5, lote/cursor, falhas do provedor, expiração e auditoria). Nenhum
  teste chama o Mercado Pago real.

### Agendador

O `vercel.json` já declara uma chamada diária à rota (`0 6 * * *`, UTC) — o
plano Hobby da Vercel permite cron apenas uma vez ao dia. Para conciliar com
mais frequência, configure também um agendador externo (cron-job.org, GitHub
Actions, Uptime Robot, cron do servidor) chamando a rota a cada hora:

```bash
# a cada hora, autenticado por Bearer
curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://SEU_APP/api/cron/payments
```

Regras:

- O `CRON_SECRET` fica **só** no cofre do agendador (e no ambiente da
  aplicação). Nunca em URL, log, issue ou print.
- Uma chamada por hora (ex.: minuto 5). Não configure retentativa agressiva: a
  própria rota é idempotente, mas não há motivo para martelar.
- Sucesso = `200` com o resumo (`recurring`, `pix`, `checkedAt`). `200` com
  `skipped` é esperado em Preview (`"preview"`) ou com as flags desligadas
  (`"integracao_desativada"`) e não grava auditoria. `401` = segredo divergente;
  `503` = `CRON_SECRET` ausente (`cron_nao_configurado`) ou ambiente sem
  `MERCADOPAGO_BILLING_READY` (`integracao_indisponivel`).
- Para disparo manual de conferência, use a mesma rota com o mesmo header.

### Como comprovar a execução em Production

1. **Vercel → projeto `manageone` → Cron Jobs / Logs**: o agendamento
   `0 6 * * *` chama `GET /api/cron/payments`; procure a invocação com resposta
   `200` e o resumo. Nos logs, filtre por `/api/cron/payments` e por
   `[cron/payments]` (ignorada, bloqueada ou falha).
2. **`AuditLog`**: procure o registro mais recente `payments.reconciliation_run`
   (`entity: Payment`) e confira `metadata.at` e os contadores. Sem registro, o
   cron não rodou em ambiente apto — em Preview, sem `billingReady` ou com as
   flags desligadas a rota retorna antes de auditar, de propósito.
3. **Chamada manual autenticada** (opcional): a mesma rota com
   `Authorization: Bearer $CRON_SECRET` (variável local, nunca impressa) devolve
   o mesmo JSON; um `skipped: "preview"` confirma que a Preview não está
   conciliando.
4. Sem acesso a logs/AuditLog não há como declarar a execução diária comprovada:
   isso é pendência humana (ver `docs/LANCAMENTO.md`).

## 6. Variáveis de ambiente

| Variável | Obrigatória | Observação |
| --- | --- | --- |
| `MERCADOPAGO_ENV` | sim com credencial | **`test` ou `production`**, exatamente. Ausente/inválido = cobrança automática **desligada** (fail-closed). Nunca inferido do prefixo da credencial |
| `MERCADOPAGO_ACCESS_TOKEN` | sim | **secreta**, só no servidor |
| `MERCADOPAGO_WEBHOOK_SECRET` | sim | **secreta**; valida `x-signature` |
| `MERCADOPAGO_PUBLIC_KEY` | para cartão | pública; usada pelo MercadoPago.js |
| `MERCADOPAGO_API_BASE` | não | padrão `https://api.mercadopago.com` |
| `MERCADOPAGO_TIMEOUT_MS` | não | 3 000–25 000; padrão `12000` |
| `MERCADOPAGO_PIX_ORDERS_ENABLED` | não | `"true"` liga o Pix via Orders API (exige ambiente apto) |
| `MERCADOPAGO_CARD_ONEOFF_ENABLED` | não | cartão avulso via Orders (não usado pela tela atual) |
| `MERCADOPAGO_CARD_RECURRING_ENABLED` | não | `"true"` liga a aba de cartão recorrente (exige Public Key) |
| `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` | não | `"true"` envia `notification_url` na preapproval; padrão desligado |
| `PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED` | não | somente em Preview: `"true"` liga o simulador local (`preview_sim_*`); ignorado fora de Preview |
| `CRON_SECRET` | para conciliação | string longa e aleatória |
| `SUBSCRIPTION_GRACE_DAYS` | não | 0–30; `0` bloqueia no vencimento |

Flags só valem com `"true"` exato. Ausente = desligado. O valor **efetivo** de
cada flag é `flag pedida` **e** `ambiente apto`: sem `MERCADOPAGO_ENV` válido e
sem credencial, `PIX_ORDERS`/`CARTAO` permanecem `false` mesmo com a flag em
`true` — não há fallback silencioso para produção.

Operações fora do checkout (start/cancelar/sincronizar/conciliar) usam o mesmo
`MERCADOPAGO_BILLING_READY` pelo portão único `evaluateProviderOperationGate`
(`src/lib/payments/environment.ts`). A exceção é o cron em Preview, que nunca
roda (`allowInPreview: false`); assinaturas simuladas `preview_sim_*` são locais
e não dependem do provedor.

`GET /api/health` é público e devolve somente `{"status":"ok"}` ou
`{"status":"degraded"}`, sem expor flags, variáveis ou credenciais. Para
conferir o efeito das flags, use a tela `/assinatura` (abas disponíveis e aviso
“Ambiente de teste (sandbox)” quando `MERCADOPAGO_ENV=test`) e a resposta do
webhook descrita na seção 4; a separação de credenciais é conferida pelos
escopos de ambiente (`npx vercel env ls`).

## 6.1 Content Security Policy

A CSP é gerada em `next.config.ts`, por ambiente, e enviada em **todas** as
respostas. Libera apenas o escopo do provedor (`https://*.mercadopago.com`) e o
host exato do widget oficial do `security.js` (`https://www.mercadolibre.com`):

| Diretiva | Origens | Por quê |
| --- | --- | --- |
| `script-src` | `'self'`, `'unsafe-inline'`, `https://*.mercadopago.com`, `https://www.mercadolibre.com` | `sdk.mercadopago.com` (MercadoPago.js), complementos do domínio do país e widget do `security.js` (Device ID) |
| `frame-src` | `'self'`, `https://*.mercadopago.com` | campos PCI (número, validade, CVV) são iframes do provedor |
| `connect-src` | `'self'`, `https://*.mercadopago.com`, `https://www.mercadolibre.com` | tokenização, eventos e consultas do SDK e do `security.js` |
| `img-src` | `'self'`, `data:`, `blob:`, `https://*.mercadopago.com` | ícones/bandeiras e QR do provedor |

Mantidas as defesas anteriores: `frame-ancestors 'none'`, `object-src 'none'`,
`base-uri 'self'`, `form-action 'self'`. Em desenvolvimento entram
`'unsafe-eval'` + `ws:` (HMR); em produção, `upgrade-insecure-requests` e HSTS.
`'unsafe-inline'` em `script-src`/`style-src` é exigência do App Router sem
nonce — evolução futura, não requisito do sandbox.

**Como conferir o CardForm sem violação:** abra a aba de cartão com o DevTools
na aba Console/Network e monte o formulário. Não deve aparecer
`Refused to frame` nem `Refused to connect` para `*.mercadopago.com`. Se
aparecer para outro host (ex.: `events.mercadopago.com`), ele já está coberto
pelo curinga do fornecedor; se for um host fora de `mercadopago.com`, avalie
caso a caso — não abra `https:` genérico.

## 7. Ativação segura

A ordem importa: o Prisma Client já conhece as colunas novas, então publicar o
código antes da migração quebra as telas.

1. **Migração** (primeiro, em janela controlada). Confira o que está pendente antes:

   ```bash
   npx prisma migrate status
   npx prisma migrate deploy
   ```

2. **Credenciais** de uma aplicação de teste, gravadas pelo painel/CLI da
   hospedagem — nunca no Git nem no chat:

   ```bash
   npx vercel env add MERCADOPAGO_ACCESS_TOKEN production
   npx vercel env add MERCADOPAGO_WEBHOOK_SECRET production
   npx vercel env add MERCADOPAGO_PUBLIC_KEY production
   npx vercel env add MERCADOPAGO_ENV production
   npx vercel env add CRON_SECRET production
   npx vercel env add SUBSCRIPTION_GRACE_DAYS production   # sugestão: 3
   ```

3. **Webhook** no painel do Mercado Pago:
   `<APP_URL>/api/webhooks/mercadopago` com os tópicos `orders`,
   `payment`, `subscription_preapproval` e `subscription_authorized_payment`
   (detalhe e validação na seção 4). Copie a chave secreta do webhook para
   `MERCADOPAGO_WEBHOOK_SECRET`; sem ela o endpoint responde `503`.
4. **CSP**: já implementada em `next.config.ts` (seção 6.1). Confirme no
   sandbox que o CardForm monta sem `Refused to frame/connect`.
5. **Flags, uma por vez**, testando em sandbox: primeiro
   `MERCADOPAGO_PIX_ORDERS_ENABLED`, depois
   `MERCADOPAGO_CARD_RECURRING_ENABLED`. Reverta a flag se o teste falhar; a tela
   volta a informar indisponibilidade até a flag ser religada.
6. **Conciliação**: o cron diário do `vercel.json` (`0 6 * * *`) já chama a
   rota; opcionalmente cadastre um agendador externo horário (seção 5). Confirme
   um `200` com resumo.

### Sandbox

- Use **duas aplicações** no Mercado Pago (teste e produção) e nunca misture
  credenciais. Cada aplicação tem seu par Access Token/Public Key e sua chave
  de webhook.
- `MERCADOPAGO_ENV=test` **precisa** ser declarado. Hoje a credencial de teste
  também começa com `APP_USR`, então o prefixo não distingue ambientes — o que
  separa é a declaração + a credencial copiada do seletor "Teste" do painel.
- Sem `MERCADOPAGO_ENV` válido, a cobrança automática fica **desligada**
  (fail-closed): a tela informa que o pagamento está indisponível (sem fallback
  manual). O motivo aparece nos testes
  automatizados de `payments-environment` e nos logs de inicialização — o
  `/api/health` não expõe configuração.
- A tela de assinatura exibe o aviso "Ambiente de teste (sandbox)" quando
  `MERCADOPAGO_ENV=test` e o checkout está ligado.
- Contas de teste e cartões de teste são gerados no painel de desenvolvedores.
- Webhooks de sandbox exigem URL pública (túnel ou preview). Confirme o
  ambiente pela tela `/assinatura` (aviso de sandbox) e pelos escopos de
  variáveis da Vercel; o endpoint do webhook não expõe configuração.

## 8. Como testar sem cobrar

```bash
npm test          # regras, HMAC, cliente HTTP e recorrência com mocks
npm run typecheck
npm run build
```

- `tests/payments-billing.test.ts`: renovação mensal (fim de mês, bissexto),
  tolerância, exclusividade de modo, próxima cobrança e `hasActiveAccess`
  (carência por `SUBSCRIPTION_GRACE_DAYS`).
- `tests/payments-subscriptions.test.ts`: criar/cancelar/aplicar/reconciliar com
  banco e provedor simulados — inclusive recusa de `processed` sem pagamento
  aprovado, proteção contra cobrança dupla, escrita condicionada (cancelamento
  não sobrescreve período renovado concorrentemente), **gate R5**
  (`billingReady=false` não toca no provedor) e **simulação R7**
  (`preview_sim_*` local).
- `tests/payments-environment.test.ts` e
  `tests/payments-environment-matrix.test.ts`: separação
  **Production × Preview × Sandbox** (`MERCADOPAGO_ENV` declarado, fail-closed,
  typo = inválido, Preview com credencial de produção bloqueada, flags efetivas,
  gate do cron/`allowInPreview`, mensagem sem segredo).
- `tests/payments-webhook.test.ts`, `tests/payments-webhook-route.test.ts`,
  `tests/payments-webhook-processor.test.ts`: HMAC, handler HTTP (503/401/400,
  `integracao_desativada` sem `WebhookEvent`, dedupe, falhas 404/502/500) e
  processamento autenticado dos tópicos Order/Pagamentos/Planos e assinaturas
  (incluindo `preview_sim_*` ignorado).
- `tests/payments-cron-route.test.ts`: auth do cron, gate de Preview/ambiente/
  flags, exclusão de `preview_sim_*`, cursor Pix, expiração, falhas e auditoria
  do resumo.
- `tests/billing-actions-checkout.test.ts` e
  `tests/tenant-financial-isolation.test.ts`: R5/R7 nas Server Actions do cliente
  e do suporte (bloqueio sem `billingReady`, simulação local sem provedor).
- `tests/payments-api.test.ts`, `tests/payments-status.test.ts`,
  `tests/payments-client-unconfigured.test.ts`: corpo da Orders API, mapeamento e
  cliente sem credencial.
- `tests/ai-*.test.ts`: não é de pagamento, mas cobre a guarda de saída que
  impede a IA de confirmar ações financeiras.
- Nenhum teste toca o banco de produção, o Mercado Pago real ou credenciais.
  Todos os valores usados nos testes são fictícios.

Estado em 16/12/2026 (branch `fix/mp-full-audit-20261216`): CI #222 — **545 testes em
42 arquivos** aprovados (`vitest run`), TypeScript, ESLint, Prisma validate,
migrations em PostgreSQL descartável, constraints multi-tenant e auditoria de
dependências (0 vulnerabilidades) sem erros.

## 9. Rollback

- **Flag**: desligar `MERCADOPAGO_*_ENABLED` faz a tela informar indisponibilidade
  na hora (não há fallback manual); as rotas novas respondem `ignored` e o
  webhook não processa.
- **Cron**: remover o agendamento ou apagar `CRON_SECRET` (a rota passa a 503).
- **Migração**: os campos são nullable ou têm default. Reverter o código antes
  de dropar colunas; não remova `WebhookEvent` com eventos pendentes.
- **Recorrência já criada**: cancele em `/assinatura` (ou no painel do Mercado
  Pago). Desligar a flag **não** cancela assinaturas existentes no provedor.

## 10. Limitações e pendências externas

- A conta Mercado Pago precisa estar **aprovada para Assinaturas**; sem isso o
  `POST /preapproval` é recusado.
- Não há reembolso/estorno pela interface: isso continua no painel do provedor.
- Cartão recorrente é só crédito; débito existe apenas em pagamento avulso.
- A criação da recorrência depende de `MERCADOPAGO_PUBLIC_KEY` correta para o
  ambiente — chave de teste com token de produção (ou o contrário) falha na
  tokenização.
- Vercel Hobby é para uso não comercial; um produto pago exige plano compatível.
- Conciliação: veja as limitações da seção 5 (cron diário pode atrasar a
  correção de falha em até ~24 h; cursor Pix só avança após o lote; recorrência
  sem paginação persistente; sem lock global — a idempotência protege contra
  período duplicado).
- Em 15/12/2026, no escopo Production da Vercel existem `MERCADOPAGO_ENV`,
  `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_PUBLIC_KEY`,
  `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_PIX_ORDERS_ENABLED` e
  `MERCADOPAGO_CARD_RECURRING_ENABLED` (verificado somente por nome/escopo; os
  valores não foram lidos nesta missão). `MERCADOPAGO_CARD_ONEOFF_ENABLED`,
  `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` e `SUBSCRIPTION_GRACE_DAYS` não
  existem em Production. A validação real de cobrança não foi executada
  (OP-06/OP-17 em [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md)).
- O fluxo Pix legado (`/api/pix/webhook` e `/v1/payments`) e a confirmação
  manual no admin foram removidos. Pagamentos antigos em andamento devem ser
  conferidos diretamente no painel do Mercado Pago.

## 11. Onde olhar quando algo falha

| Sintoma | Onde investigar |
| --- | --- |
| Cliente pagou e não liberou | `payment.providerStatus`, `GET /api/webhooks/mercadopago`, `WebhookEvent` no admin, cron |
| Histórico do painel Mercado Pago sem entregas | conferir aplicação/ambiente, URL, tópicos salvos, evento disparado e resultado de simulação no painel; flags locais não explicam painel externo vazio (seção 4) |
| Webhook responde 401 | `MERCADOPAGO_WEBHOOK_SECRET` diferente do painel, `ts` fora da tolerância; log `[mp/webhook] assinatura rejeitada` |
| Webhook responde 503 | segredo ausente no ambiente |
| Webhook responde 502 | falha transitória do provedor; evento fica sem `processedAt` e será reenviado; `AuditLog payment.webhook_failed` com `transient: true` |
| Webhook responde 500 | falha permanente do provedor (`4xx` ≠ 404) ou falha ao registrar evento; conferir `[mp/webhook] falha ao processar` / `falha ao registrar evento` |
| Cancelar/sincronizar/A start diz “indisponível” | `MERCADOPAGO_BILLING_READY=false` (sem `MERCADOPAGO_ENV` válido ou sem credencial, ou Preview com credencial de produção); log/escopos Vercel |
| Cron responde `skipped: "preview"` | esperado em Preview: o cron nunca concilia fora de Produção/ambiente apto |
| Cron responde `skipped: "integracao_desativada"` | flags efetivas desligadas; o cron não consulta o provedor |
| Cron responde 503 `integracao_indisponivel` | ambiente sem `billingReady`; conferir `MERCADOPAGO_ENV`/credenciais |
| Cron “não rodou” / sem `AuditLog` | Preview, flags desligadas ou `billingReady=false` retornam antes de auditar; conferir Cron Jobs/logs da Vercel e `CRON_SECRET` (seção 5) |
| Webhook retorna `preview_simulation_ignorada` | esperado para vínculo `preview_sim_*`; em `subscription_preapproval` não há consulta; em `subscription_authorized_payment`/`payment` pode ocorrer GET inicial do recurso notificado para identificar a assinatura, mas não há consulta da preapproval, busca de cobranças nem aplicação de pagamento após reconhecer a simulação |
| Cartão não carrega | CSP, `MERCADOPAGO_PUBLIC_KEY`, bloqueador de script |
| `POST /preapproval` recusado | conta sem aprovação de Assinaturas, token inválido/expirado, chave de teste em produção |
| Tela do cartão diz “não aprovou a validação do cartão” | log `[billing] falha ao criar assinatura` com `providerMessage: CC_VAL_433...`; conferir `deviceIdSent`/`deviceSessionIdSent`, CSP do `security.js` e orientar o cliente a revisar os dados e tentar outro cartão (seção 3) |
| Tela do Pix diz “não conseguiu processar a transação. Referência de suporte: …” | HTTP 402 do Mercado Pago com order criada e transação `processing_error`; o `Payment` fica `RECUSADO` com os IDs do provedor. Conferir a order no painel do MP com a referência (`x-request-id`) e acionar o suporte do provedor se persistir |
| Pix bloqueado | recorrência autorizada — cancelar antes (`canStartPix`) |
| Acesso caiu no vencimento | `SUBSCRIPTION_GRACE_DAYS = 0` ou pagamento não confirmado |

Referências oficiais: [Orders API](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/landing),
[Assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/landing),
[Webhooks](https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks)
e [CardForm / MercadoPago.js](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/integration-configuration/card-form).
