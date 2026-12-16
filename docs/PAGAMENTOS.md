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
- `hasModuleAccess` (introduzida na PR #24, aberta): regra única usada pelo
  login, por `requireActiveSubscription`, pelo shell, pela tela `/assinatura` e
  pela tela admin da empresa — exige `status === "ATIVA"` **e**
  `hasActiveAccess(subscription, now, graceDays)`. Evita que o login mande o
  cliente para `/assinatura` durante a carência enquanto os módulos já estão
  liberados, e que a tela `/assinatura` mostre acesso ativo para assinatura
  `VENCIDA` ainda dentro da tolerância.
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

Ordem de defesa:

1. **Sem `MERCADOPAGO_WEBHOOK_SECRET`** → `503` (nunca fica aberto por omissão).
2. `x-signature` (HMAC-SHA256, manifesto `id:<data.id>;request-id:...;ts:...;`)
   → inválida responde `401`. Aceita `ts` em segundos ou milissegundos e
   `data.id` minusculizado.
3. Tópico fora do escopo → `200` com `ignored` (para o provedor parar de
   reenviar).
4. Deduplicação em `WebhookEvent.dedupeKey` (tópico + recurso + evento/ação).
   Repetido → `200 duplicate`.
5. **Consulta autenticada** ao recurso. O corpo da notificação é só um aviso.
6. Falha transitória do provedor → `502`/`500` sem `processedAt`, para o
   reenvio (a cada ~15 min) ou o cron tentar de novo.

Tópicos aceitos:

| Tópico | Recurso consultado |
| --- | --- |
| `order` / `orders` | `GET /v1/orders/{id}` |
| `payment` / `payments` | `GET /v1/payments/{id}` |
| `subscription_preapproval` | `GET /preapproval/{id}` |
| `subscription_authorized_payment` | `GET /authorized_payments/{id}` + pagamento |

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
| **Order** (Checkout Transparente / QR / Point) | `order` | Pix/cartão avulso pela Orders API |
| **Pagamentos** | `payment` | fluxo Pix legado (`/v1/payments`) |
| **Assinaturas** (`subscription_preapproval`) | `subscription_preapproval` | criação/estado da assinatura recorrente |
| **Pagamentos de assinatura** (`subscription_authorized_payment`) | `subscription_authorized_payment` | cada mensalidade cobrada no cartão |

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
   assinatura válida e todas as flags desligadas → `200 {"ok":true,"ignored":"integracao_desativada"}`.
3. Gere uma cobrança de teste (Pix de teste ou cartão de teste) e confira o
   `AuditLog`/`WebhookEvent` correspondente.
4. O painel tem o botão de **reenviar** notificações; use-o para testar a
   assinatura HMAC depois de ajustar o secret.

## 5. Conciliação agendada

`GET /api/cron/payments`, protegida por `CRON_SECRET` (Bearer ou
`x-cron-secret`). Sem o segredo configurado → `503`; segredo errado → `401`.

O que ela faz, a cada execução:

1. Percorre até 50 assinaturas `CARD_RECURRING` e consulta a preapproval + as
   `authorized_payments` (recupera webhook perdido).
2. Percorre até 50 orders Pix `PENDENTE` e aplica a mesma decisão do webhook.
3. Marca como `RECUSADO` a order vencida há mais de 2h sem pagamento.
4. Registra um `AuditLog` (`payments.reconciliation_run`) com o resumo.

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
- **Expiração de Pix:** orders `PENDENTE` só são marcadas `RECUSADO` quando
  `processWebhook` retorna `pedido_pendente` e `pixExpiresAt + 2 h < now`.
- **Cobertura:** a rota está coberta por 19 testes com mocks em
  `tests/cron-payments-route.test.ts` (PR #27, `711672f` — auth por
  `CRON_SECRET`/`x-cron-secret`, `503`/`401`, lote/cursor, compare-and-set,
  concorrência, falhas do provedor, expiração e auditoria); branch com
  **471 testes**. Nenhum teste chama o Mercado Pago real.

### Agendador

O `vercel.json` já declara uma chamada diária à rota (`0 6 * * *`) — o plano
Hobby da Vercel permite cron apenas uma vez ao dia. Para conciliar com mais
frequência, configure também um agendador externo (cron-job.org, GitHub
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
- Sucesso = `200` com o resumo (`reconciled`, `expired`, `checked`). `401` =
  segredo divergente; `503` = `CRON_SECRET` ausente na aplicação.
- Para disparo manual de conferência, use a mesma rota com o mesmo header.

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
| `CRON_SECRET` | para conciliação | string longa e aleatória |
| `SUBSCRIPTION_GRACE_DAYS` | não | 0–30; `0` bloqueia no vencimento |

Flags só valem com `"true"` exato. Ausente = desligado. O valor **efetivo** de
cada flag é `flag pedida` **e** `ambiente apto`: sem `MERCADOPAGO_ENV` válido e
sem credencial, `PIX_ORDERS`/`CARTAO` permanecem `false` mesmo com a flag em
`true` — não há fallback silencioso para produção.

`GET /api/health` é público e devolve somente `{"status":"ok"}` ou
`{"status":"degraded"}`, sem expor flags, variáveis ou credenciais. Para
conferir o efeito das flags, use a tela `/assinatura` (abas disponíveis e aviso
“Ambiente de teste (sandbox)” quando `MERCADOPAGO_ENV=test`) e a resposta do
webhook descrita na seção 4; a separação de credenciais é conferida pelos
escopos de ambiente (`npx vercel env ls`).

## 6.1 Content Security Policy

A CSP é gerada em `next.config.ts`, por ambiente, e enviada em **todas** as
respostas. Libera apenas o escopo do provedor (`https://*.mercadopago.com`):

| Diretiva | Origens | Por quê |
| --- | --- | --- |
| `script-src` | `'self'`, `'unsafe-inline'`, `https://*.mercadopago.com` | `sdk.mercadopago.com` (MercadoPago.js) e complementos do domínio do país |
| `frame-src` | `'self'`, `https://*.mercadopago.com` | campos PCI (número, validade, CVV) são iframes do provedor |
| `connect-src` | `'self'`, `https://*.mercadopago.com` | tokenização, eventos e consultas do SDK |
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
  tolerância, exclusividade de modo, próxima cobrança e `hasModuleAccess`
  (regressão da carência no login/sessão/shell e na tela `/assinatura`,
  inclusive `VENCIDA` dentro da tolerância; PR #24 — 457 testes no branch).
- `tests/payments-subscriptions.test.ts`: criar/cancelar/aplicar/reconciliar com
  banco e provedor simulados — inclusive recusa de `processed` sem pagamento
  aprovado e proteção contra cobrança dupla.
- `tests/payments-environment.test.ts`: separação sandbox × produção
  (`MERCADOPAGO_ENV` declarado, fail-closed, typo = inválido, mensagem sem
  segredo).
- `tests/payments-webhook.test.ts`, `tests/payments-api.test.ts`,
  `tests/payments-status.test.ts`: assinatura, corpo da Orders API e mapeamento.
- `tests/cron-payments-route.test.ts` (PR #27, 19 testes): autenticação da
  rota do cron, recorrência, cursor Pix, expiração, concorrência, falhas e
  auditoria `payments.reconciliation_run` — com o provedor e o banco simulados.
- `tests/ai-service.test.ts` (PR #28, 32 testes): não é de pagamento, mas cobre
  a guarda de saída que impede a IA de confirmar ações financeiras.
- Nenhum teste toca o banco de produção, o Mercado Pago real ou credenciais.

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
| Webhook responde 401 | `MERCADOPAGO_WEBHOOK_SECRET` diferente do painel, `ts` fora da tolerância |
| Webhook responde 503 | segredo ausente no ambiente |
| Cartão não carrega | CSP, `MERCADOPAGO_PUBLIC_KEY`, bloqueador de script |
| `POST /preapproval` recusado | conta sem aprovação de Assinaturas, token inválido/expirado, chave de teste em produção |
| Pix bloqueado | recorrência autorizada — cancelar antes (`canStartPix`) |
| Acesso caiu no vencimento | `SUBSCRIPTION_GRACE_DAYS = 0` ou pagamento não confirmado |

Referências oficiais: [Orders API](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/landing),
[Assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/landing),
[Webhooks](https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks)
e [CardForm / MercadoPago.js](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/integration-configuration/card-form).
