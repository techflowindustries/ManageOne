# Pendências operacionais — ManageOne

Estado de referência: **16/12/2026** (horário de São Paulo). A `main` está
no commit `732b4c7` (PR #22 mergeada) e a versão foi publicada em Production
com deployment READY, sem migration nem escrita no banco. A PR #39
(`fix/mp-full-audit-20261216`) permanece aberta e não mergeada; seu relatório
registra 545 testes aprovados na CI #222, TypeScript, ESLint, Prisma validate/generate e
build aprovados. A PR #39 recebeu uma correção adicional de concorrência no
espelho de preapproval e testes de regressão; a CI #222 terminou verde em
16/12/2026, com 42 arquivos e 545 testes aprovados, além de Prisma, migrations
descartáveis, constraints multi-tenant, TypeScript, ESLint e auditoria de
dependências sem vulnerabilidades. O cron Production ainda aguarda
evidência da primeira execução agendada (consulta de logs sem escrita; foi
programada uma verificação para 17/12/2026 às 03:15, horário de São Paulo).
As flags de pagamentos Pix Orders e cartão recorrente em Production foram
consultadas e permanecem `false`; portanto não há conciliação/cobrança ativa
por essas rotas. A validação de pagamento real continua bloqueada. O
consolidado anterior está em
[`docs/RELATORIO-PROGRESSO-MISSAO2.md`](RELATORIO-PROGRESSO-MISSAO2.md).
Este documento reúne **apenas o que depende de pessoa, credencial, decisão
humana ou serviço externo** — não é uma lista de tarefas de código.

> **Regra de segurança:** nenhum valor secreto (token, senha, connection string,
> chave de criptografia, Client Secret) deve ser colado neste arquivo, em
> issues, prints ou commits. Os nomes das variáveis aparecem aqui; os valores
> ficam no cofre/painel da Vercel ou no gerenciador de senhas da responsável.

## Legenda de estados

| Estado | Significado |
| --- | --- |
| `PENDENTE DE CREDENCIAL` | Depende de uma credencial/conta externa ainda não configurada em Production |
| `PENDENTE DE DECISÃO HUMANA` | Depende de aprovação, revisão ou escolha de uma pessoa |
| `BLOQUEADO POR SEGURANÇA` | Não deve ser executado nesta missão por regra da missão (Production, segredos, cobrança real) |
| `CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL` | Implementado e coberto por testes/CI, mas sem execução ponta a ponta no ambiente real |

## 1. Resumo

| ID | Pendência | Estado | Quem resolve |
| --- | --- | --- | --- |
| OP-01 | Caixa Gmail central em Production (`GMAIL_*` + OAuth) | `PENDENTE DE CREDENCIAL` | Responsável pela conta `manageone.servicess@gmail.com` |
| OP-02 | SMTP alternativo em Production (fallback opcional) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-03 | `CRON_SECRET` em Production (validar execução do cron e decidir agendamento mais frequente) | `CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL` | Responsável |
| OP-04 | `SUPPORT_EMAIL` / `SUPPORT_WHATSAPP` reais | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-05 | IA em Production (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`) | `CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL` | Responsável |
| OP-06 | Credenciais/flags do Mercado Pago em Production e validação de cobrança | `PENDENTE DE DECISÃO HUMANA` | Responsável + conta Mercado Pago |
| OP-07 | Dados legais (`LEGAL_COMPANY_NAME`, `LEGAL_CNPJ`, `LEGAL_ADDRESS`) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-08 | Revisão jurídica de termos, privacidade, cancelamento e LGPD | `PENDENTE DE DECISÃO HUMANA` | Responsável / jurídico |
| OP-09 | Plano da Vercel (Hobby não permite uso comercial; cron 1x/dia) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-10 | Revisão/merge das PRs abertas, incluindo #39 (auditoria Mercado Pago) | `PENDENTE DE DECISÃO HUMANA` | Revisão humana |
| OP-11 | PRs Dependabot #14 e #15 (superseded pela PR #22) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-12 | Limpeza das branches remotas antigas (`delete_branch_on_merge` já ativado) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-13 | Backup de longo prazo, teste de restauração e higiene de índices do Neon | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-14 | Restrição de rede do Neon (`allowed_ips` vazio) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-15 | Fixtures `pv20261215…` no Neon Sandbox | `PENDENTE DE DECISÃO HUMANA` (preservadas) | Responsável |
| OP-16 | Validação real de e-mail em Production (após OP-01/OP-02) | `BLOQUEADO POR SEGURANÇA` até configurar provedor | Responsável |
| OP-17 | Validação de cobrança real Mercado Pago (após OP-06) | `BLOQUEADO POR SEGURANÇA` (sem cobranças reais nesta missão) | Responsável |
| OP-18 | Habilitar `secret_scanning_non_provider_patterns` / validity checks | `PENDENTE DE DECISÃO HUMANA` (limitação de conta/plano) | Responsável |
| OP-19 | Monitoramento externo e alertas (uptime, cron, webhooks, e-mail) | `PENDENTE DE DECISÃO HUMANA` | Responsável |

## 2. Produção — credenciais e segredos

Auditoria somente leitura de Production em 15/12/2026: banco Neon
`manageone` (`patient-dew-33597699`, branch `main`) com 16 migrações
aplicadas, 32 tabelas, 0 constraints não validadas, 13 FKs para `Membership`
todas validadas; **0 linhas em `GmailMailbox`**, **0 em `WebhookEvent`** e
**0 em `PaymentReconciliationCursor`**. Nenhum valor secreto foi lido,
impresso ou alterado.

**Variáveis existentes no escopo Production (somente nomes/escopos, sem ler
valores):** `DATABASE_URL`, `APP_URL`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`,
`MERCADOPAGO_ENV`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_PUBLIC_KEY`,
`MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_PIX_ORDERS_ENABLED`,
`MERCADOPAGO_CARD_RECURRING_ENABLED` e `CRON_SECRET` (`AI_API_KEY` também no
escopo Preview). **Não existem em Production:** `GMAIL_*`, `SMTP_*`,
`SUPPORT_EMAIL`, `SUPPORT_WHATSAPP`, `LEGAL_*`, `MERCADOPAGO_CARD_ONEOFF_ENABLED`,
`MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` e `SUBSCRIPTION_GRACE_DAYS`.
Placeholders de sandbox (`GMAIL_*`, `SMTP_*`, `SUPPORT_EMAIL`, `PREVIEW_*`)
existem apenas no escopo Preview. Nenhuma variável foi alterada nesta missão.

### OP-01 — Caixa Gmail central em Production (`PENDENTE DE CREDENCIAL`)

- **Situação:** `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`
  e `GMAIL_TOKEN_ENCRYPTION_KEY` não estão configurados em Production e não há
  caixa conectada. “Esqueci minha senha” mantém resposta genérica e **não
  envia e-mail** (não há simulação).
- **Impacto:** usuários que esquecerem a senha dependem do suporte
  administrativo. A Caixa de entrada do admin (`/admin/email`) também fica
  indisponível.
- **O que fazer:** seguir o procedimento passo a passo de
  [`docs/GMAIL.md`](GMAIL.md), usando a conta `manageone.servicess@gmail.com`.
  Resumo: criar/ativar Gmail API + OAuth consent screen no Google Cloud,
  cadastrar o redirect URI de Production, gravar as 4 variáveis no escopo
  **Production** da Vercel, publicar com autorização, conectar em
  `/admin/email` e executar o teste real de recebimento (OP-16).
- **Evidência:** `docs/LANCAMENTO.md` §3, `docs/GMAIL.md`, inspeção Neon de
  Production (`GmailMailbox = 0`).

### OP-02 — SMTP alternativo em Production (`PENDENTE DE DECISÃO HUMANA`)

- **Situação:** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e
  `SMTP_FROM` ausentes. O SMTP é fallback quando a caixa Gmail não está
  disponível e também envia o aviso de novo chamado de suporte para
  `SUPPORT_EMAIL`.
- **Decisão:** configurar SMTP (provedor transacional com SPF/DKIM) como
  reserva ou operar apenas com a caixa Gmail (OP-01).
- **Não fazer:** não usar SMTP com credenciais pessoais sem consentimento nem
  colar senha em issues/chat.

### OP-03 — `CRON_SECRET` em Production (`CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL`)

- **Situação:** `CRON_SECRET` **existe** no escopo Production da Vercel
  (verificado somente pelo nome/escopo em 15/12/2026; o valor não foi lido).
  A rota `GET /api/cron/payments` é fail-closed: continua respondendo `503` se
  o segredo estiver ausente, e o `vercel.json` agenda a chamada diária
  (`0 6 * * *`, UTC).
- **O que falta (validação humana):** conferir nos logs da Vercel se a execução
  agendada retornou `200` com resumo; opcionalmente configurar um agendador
  externo horário com `Authorization: Bearer <CRON_SECRET>` (decisão humana —
  a rota precisa aceitar tráfego externo e o segredo fica no cofre do
  agendador). Não foi feita rotação de segredo nesta missão.
- **Limitações conhecidas da conciliação (auditadas em 16/12/2026, PR #27):**
  com o cron nativo diário do Hobby, uma falha de conciliação pode levar até
  ~24 h para ser corrigida; o cursor Pix só avança depois de concluir o lote
  de 50 e usa compare-and-set; a varredura de assinaturas `CARD_RECURRING`
  consulta no máximo 50 por `updatedAt asc`, sem paginação persistente; não
  existe lock global — a ativação idempotente impede período duplicado, mas
  execuções simultâneas podem repetir consultas ao provedor. A rota está
  coberta por 19 testes com mocks (`tests/cron-payments-route.test.ts`,
  PR #27) e as limitações estão detalhadas em
  [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) §5.
- **Evidência:** `vercel env ls --environment production` (nomes/escopos),
  `src/app/api/cron/payments/route.ts`, `vercel.json`, PR #27
  (`711672f`), [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) §5.

### OP-04 — `SUPPORT_EMAIL` / `SUPPORT_WHATSAPP` reais (`PENDENTE DE DECISÃO HUMANA`)

- **Situação:** ausentes em Production; telas de suporte e páginas públicas
  exibem apenas o que está configurado, sem inventar contato. `SUPPORT_EMAIL`
  também é o destinatário do aviso de novo chamado (requer SMTP).
- **O que fazer:** preencher com canais reais da responsável.

### OP-05 — IA em Production (`CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL`)

- **Situação:** `AI_BASE_URL`, `AI_API_KEY` e `AI_MODEL` **existem** no escopo
  Production da Vercel (verificado somente por nome/escopo em 15/12/2026; os
  valores não foram lidos). Nesta missão a IA foi exercitada apenas com mocks,
  sem chamadas pagas, então não houve validação real de resposta/consumo em
  Production. O comportamento de `src/lib/services/ai.ts` (política, limites,
  reserva/estorno de cota, histórico, timeout, respostas inválidas e guarda de
  saída) está coberto por 32 testes com mocks em `tests/ai-service.test.ts`
  (PR #28, `bba6656`; branch com 484 testes).
- **O que falta (validação humana):** confirmar em uma conta de teste que
  `/ia` responde citando apenas dados da própria empresa e que o consumo
  aparece na barra mensal, respeitando o limite por empresa em
  `CompanySettings.aiMonthlyLimit` (`src/lib/ai-limit.ts`).
- **Cuidado:** a chave fica somente no servidor; nunca copiá-la para issues,
  prints ou chat.

### OP-06 — Mercado Pago em Production (`PENDENTE DE DECISÃO HUMANA`)

- **Situação:** as variáveis `MERCADOPAGO_ENV`, `MERCADOPAGO_ACCESS_TOKEN`,
  `MERCADOPAGO_PUBLIC_KEY`, `MERCADOPAGO_WEBHOOK_SECRET`,
  `MERCADOPAGO_PIX_ORDERS_ENABLED` e `MERCADOPAGO_CARD_RECURRING_ENABLED`
  **existem** no escopo Production da Vercel (verificado somente por
  nome/escopo em 15/12/2026; os valores não foram lidos e não se sabe por este
  meio se as flags estão ligadas). Não existem em Production:
  `MERCADOPAGO_CARD_ONEOFF_ENABLED`,
  `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` e `SUBSCRIPTION_GRACE_DAYS`.
- **O que NÃO foi feito (por regra da missão):** nenhuma cobrança real, criação
  de pagamento real, alteração de credenciais, mudança de configuração
  financeira, deploy em Production ou migration em Production. A conta Mercado
  Pago precisa estar aprovada para **Assinaturas**.
- **Referência das variáveis** (detalhe completo em
  [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) §4 e §7):

  | Variável | Em Production (nome) | Observação |
  | --- | --- | --- |
  | `MERCADOPAGO_ENV` | presente | precisa ser exatamente `production`; ausente/inválido desliga a cobrança |
  | `MERCADOPAGO_ACCESS_TOKEN` | presente | secreta, só no servidor; não lida nesta missão |
  | `MERCADOPAGO_PUBLIC_KEY` | presente | pública, usada pelo MercadoPago.js |
  | `MERCADOPAGO_WEBHOOK_SECRET` | presente | valida `x-signature`; sem ela o webhook responde 503 |
  | `MERCADOPAGO_PIX_ORDERS_ENABLED` | presente | valor não lido; ligar/validar por último se ainda não estiver |
  | `MERCADOPAGO_CARD_RECURRING_ENABLED` | presente | valor não lido; depende de Public Key correta e teste |
  | `MERCADOPAGO_CARD_ONEOFF_ENABLED` | ausente | manter ausente/`false`; cartão avulso não é usado pela tela atual |
  | `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` | ausente | padrão `false`; ver docs/PAGAMENTOS.md §4 |
  | `SUBSCRIPTION_GRACE_DAYS` | ausente | decisão (sugestão 3; padrão 0) — 0–30 dias de tolerância |

- **Webhook no painel (aplicação de produção):** confirmar
  `https://<domínio-de-produção>/api/webhooks/mercadopago` com os quatro
  tópicos: `orders`, `payment`, `subscription_preapproval`,
  `subscription_authorized_payment`.
- **Validação de Sandbox:** o operador informou conclusão dos cenários
  aprovado, recusado, pendente, estorno, eventos fora de ordem e entrega/
  assinatura/registros do webhook. Isso não equivale a validação financeira
  em Production.
- **Decisão pendente:** confirmar no painel do Mercado Pago a aplicação de
  produção (credenciais/URL/chave secreta), a aprovação para Assinaturas e
  manter as flags desligadas até autorização explícita da responsável.
  A validação real de cobrança (OP-17) permanece bloqueada.
- **Evidência:** `vercel env ls --environment production` (nomes/escopos),
  `docs/PAGAMENTOS.md`, auditoria somente leitura dos bancos em 15/12/2026,
  CI `validate` (que inclui teste de concorrência de ativação).

## 3. Dados legais e suporte

### OP-07 — Dados legais (`PENDENTE DE DECISÃO HUMANA`)

- `LEGAL_COMPANY_NAME`, `LEGAL_CNPJ` (ou CPF, se pessoa física) e
  `LEGAL_ADDRESS` ausentes em Production. Enquanto faltarem, as páginas
  legais exibem aviso de rascunho e marcadores `[PREENCHER]`.
- `LEGAL_DPO_NAME` e `LEGAL_CONTACT_EMAIL` já têm padrão público no código
  (Maria Madalena Barbosa Cabral de Lima / `manageone.servicess@gmail.com`);
  `LEGAL_DPO_EMAIL` pode sobrescrever o endereço do DPO.
- **Não preencher com dados fictícios:** usar somente dados reais fornecidos
  pela responsável.

### OP-08 — Revisão jurídica (`PENDENTE DE DECISÃO HUMANA`)

- Revisar termos de uso, política de privacidade, política de cancelamento e
  fluxo LGPD (`/dados`, solicitações em `/admin/solicitacoes`). O conteúdo
  atual é um modelo técnico, não parecer jurídico.

## 4. Infraestrutura, GitHub e entrega

### OP-09 — Plano da Vercel (`PENDENTE DE DECISÃO HUMANA`)

- O projeto `manageone` está no plano **Hobby**, destinado a uso não comercial.
  Para operar o SaaS pago é necessário plano compatível (decisão/custo da
  responsável — nada foi contratado).
- Limitações atuais do Hobby relevantes:
  - Cron nativo apenas **1 execução por dia**. O `vercel.json` agenda
    `GET /api/cron/payments` às `0 6 * * *` (UTC); para conciliar de hora em
    hora é necessário agendador externo gratuito autenticado por
    `CRON_SECRET` (ex.: cron-job.org, GitHub Actions agendado) ou plano pago.
  - Sem garantias de SLA/uso comercial; função configurada com
    `maxDuration = 30s` e região `gru1` (São Paulo).
  - Deployment Protection (SSO) está ativa nas Previews — manter; qualquer
    acesso automatizado exige bypass temporário revogado ao final (procedimento
    em [`docs/PREVIEW.md`](PREVIEW.md)).
- **Alternativa sem custo imediato:** permanecer no Hobby apenas enquanto não
  houver cobrança de clientes; ao abrir ao público, migrar para plano
  compatível (Vercel Pro) ou instalação própria (VPS + proxy reverso HTTPS,
  conforme [`docs/IMPLANTACAO.md`](IMPLANTACAO.md)) antes de cobrar.

### OP-10 — Revisão/merge de PRs (`PENDENTE DE DECISÃO HUMANA`)

Estado consultado no GitHub em 16/12/2026. A `main` está no commit
`732b4c7`; a PR #22 foi **mergeada** e publicada em Production com deployment
READY. A PR #39 é a única PR aberta diretamente contra `main` nesta revisão.

| PR | Estado atual | Ação |
| --- | --- | --- |
| #22 release para `main` | **MERGEADA**; commit `732b4c7` | Nenhuma; release já publicada |
| #24 correção de login/carência | ABERTA contra `sandbox/mercadopago`; 19 commits atrás de `main`; Preview validado (49/49) | Rebase sobre `main`, CI e revisão antes de merge |
| #26 scripts de backup/restore | ABERTA contra `sandbox/mercadopago`; 19 commits atrás de `main` | Corrigir proteção contra `dropdb` de banco preexistente; rebase e CI; não executar sem plano |
| #27 testes de cron/conciliação | ABERTA contra `sandbox/mercadopago`; 19 commits atrás; arquivo de teste separado/duplicado em relação à suíte atual | Rebase e consolidar cobertura no teste atual do cron |
| #28 testes da IA | ABERTA contra `sandbox/mercadopago`; 19 commits atrás de `main` | Rebase, CI e revisar mocks/isolamento antes de merge |
| #39 auditoria Mercado Pago | ABERTA contra `main`; 12 arquivos; CI #222 verde (42 arquivos/545 testes) | Revisão final humana; **não mergear automaticamente** |
| #23, #25, #29, #30 e #31 | **MERGEADAS** em `sandbox/mercadopago` | Nenhuma ação de merge pendente para essas PRs |

A PR #39 teve uma execução CI intermediária com uma asserção antiga reprovada;
a fixture e a expectativa foram corrigidas no commit `17dbf98`. A execução
CI #222 posterior concluiu com sucesso: 42 arquivos / 545 testes aprovados,
Prisma e migrations em PostgreSQL descartável, constraints multi-tenant,
regressão de ativação concorrente, TypeScript, ESLint e auditoria de
vulnerabilidades (0 encontradas). Não há reviews formais nem threads de revisão
registradas na PR #39 nesta consulta.

- Não fazer merge da PR #39 até a CI ficar verde e a revisão final ser aprovada.
- As PRs #24/#26/#27/#28 têm como base `sandbox/mercadopago` e estavam 19
  commits atrás da `main` na comparação de 16/12/2026. Não mergear como estão:
  rebasear/recriar sobre `main` e executar CI novamente.
- Revisão estática da PR #26 encontrou risco no `restore-test.sh`: o script
  executa `dropdb --if-exists "$TEST_DB"` antes de criar o banco temporário.
  Como `TEST_DB` é configurável, um valor incorreto pode apagar um banco
  preexistente, inclusive o banco de aplicação. Remover a exclusão prévia,
  usar nome temporário exclusivo e abortar se o alvo coincidir com o banco
  principal antes de qualquer execução.
- A PR #27 adiciona `tests/cron-payments-route.test.ts`, enquanto a `main` já
  contém `tests/payments-cron-route.test.ts`; consolidar os cenários no teste
  atual para evitar suíte duplicada/desatualizada.
- A PR #28 adiciona cobertura valiosa para o serviço de IA, mas seu arquivo
  ainda não está na `main`; rebasear e revalidar antes de integrar.
- A publicação Production atual continua sendo o commit `732b4c7`; esta
  revisão não fez merge nem deploy.

### OP-11 — PRs Dependabot #14 e #15 (`PENDENTE DE DECISÃO HUMANA`)

- #14 (`dependabot/npm_and_yarn/nodemailer-10.1.4` → `main`) e #15
  (`dependabot/npm_and_yarn/multi-0937978492` → `main`) foram abertas contra a
  `main` antiga (`nodemailer ^7.0.9`, `postcss` antigo).
- A `sandbox/mercadopago` já contém `nodemailer ^10.6.7` (lock 10.6.7),
  `postcss 8.5.35` e `next 15.5.29`, e a PR #22 substitui ambas. **Não
  mergear #14/#15** isoladamente; depois do merge da #22, elas podem ser
  fechadas como superseded (decisão humana — o estado delas não foi alterado).
- Os 24 alertas Dependabot abertos no GitHub (17 medium, 6 high, 1 low;
  nodemailer 20, postcss 4) referem-se ao `package-lock.json` da `main` antiga
  e desaparecem com a atualização via PR #22; `npm audit --audit-level=high`
  na `sandbox/mercadopago` retorna **0 vulnerabilidades** (reconferido em
  16/12/2026).
- **CodeQL e secret scanning:** 0 alertas abertos em 16/12/2026; secret
  scanning e push protection ativos. O novo script do checklist (PR #29)
  gerou 1 alerta alto do CodeQL (`js/clear-text-logging`) por interpolar
  campos de resposta HTTP no relatório; corrigido no commit `5f9348a` com
  mensagens estáticas derivadas de booleanos.

### OP-12 — Higiene do repositório (`PENDENTE DE DECISÃO HUMANA`)

- **`delete_branch_on_merge` agora está `true`** no repositório
  (aplicado em 16/12/2026; confirmado no GET do repositório). A mudança é de
  baixo risco e **não apaga nada retroativamente**: só age nos merges futuros.
  Ainda não houve merge de PR nesta missão.
- **Branches remotas (24 no total em 16/12/2026, incluindo `main` e
  `sandbox/mercadopago`; 22 além dessas, antes do push da branch desta
  documentação):**
  - **9 já incorporadas** (ancestrais de `sandbox/mercadopago`, seguro apagar
    após revisão): `chore/ci-main-and-actions-hardening` (`3142daa`),
    `chore/performance-and-eslint` (`355ac31`),
    `feat/mercadopago-only-billing` (`f9b61c8`), `fix/auth-hardening`
    (`8ca716e`), `fix/documents-and-support` (`c4d4f0c`),
    `fix/legacy-pix-cancellation` (`c35df5d`), `fix/operations-integrity`
    (`315ee87`), `fix/tenant-audit-hardening` (`9d6ef9b`) e
    `fix/webhook-dedupe-stable-event-time` (`6f5bf32`).
  - **5 de PRs antigas já resolvidas no histórico da sandbox** (merge commits
    presentes, heads não são ancestrais por histórico ter sido reescrito):
    `fix/payment-activation-row-lock` (PR #3 mergeada),
    `fix/pix-reconciliation-cursor` (PR #5 mergeada),
    `fix/honor-paid-recurring-before-cancel` (PR #6 mergeada),
    `fix/preserve-cancellation-on-paid-reconcile` (PR #7 mergeada) e
    `fix/cron-pix-reconciliation-fairness` (PR #4 **fechada sem merge**,
    substituída pelo cursor persistente — conferir antes de apagar).
  - **8 branches de PRs abertas:** `dependabot/npm_and_yarn/nodemailer-10.1.4`
    (#14), `dependabot/npm_and_yarn/multi-0937978492` (#15),
    `fix/login-grace-access-rule` (#24),
    `docs/pendencias-operacionais-20261215` (#25),
    `fix/backup-scripts-vps` (#26),
    `test/cron-reconciliation-coverage` (#27),
    `test/ai-service-coverage` (#28) e `feat/launch-checklist` (#29), além da
    branch desta documentação (`docs/relatorio-missao2-20261216`).
- **Recomendação:** depois de conferir o histórico, apagar as 14 branches
  antigas já incorporadas/resolvidas listadas acima; **manter** as branches
  das PRs abertas. Nenhuma branch foi apagada nesta missão.
- Proteções atuais: `main` e `sandbox/mercadopago` exigem PR + check
  `validate` (strict, enforce_admins, sem force push/deletion, reviews
  obrigatórios = 0, dismiss_stale = true). Sem rulesets. Manter.
- Configurações do repositório conferidas em 16/12/2026: repositório público,
  `allow_auto_merge=false`, `allow_update_branch=false`,
  `web_commit_signoff_required=false`, `has_discussions=false`.

### OP-18 — Endurecimento do GitHub (`PENDENTE DE DECISÃO HUMANA`)

- **Estado atual (16/12/2026):** `secret_scanning=enabled`,
  `push_protection=enabled`, `dependabot_security_updates=enabled`;
  `secret_scanning_non_provider_patterns=disabled` e
  `secret_scanning_validity_checks=disabled`.
- **Tentativa nesta missão:** `PATCH` no repositório enviando as duas flags
  como `enabled` retornou HTTP 200, mas o GET seguinte mostrou que ambas
  **permaneceram `disabled`** — limitação da conta/plano (repositório público
  de conta pessoal, `plan: null`). Não é possível habilitá-las por API nesta
  conta. Registrado como pendência de decisão humana (verificar se o plano ou
  uma organização permitiria; sem custo/contratação nesta missão).
- **Actions:** habilitado, `allowed_actions=selected` (ações do GitHub e
  verificadas; nenhum padrão de terceiros liberado), `sha_pinning_required=false`,
  permissão padrão do workflow `read` e `can_approve_pull_request_reviews=false`.
  Os workflows do repositório declaram `permissions: contents: read`.
- **Recomendação futura (decisão humana):** avaliar `sha_pinning_required`;
  revisar periodicamente alertas CodeQL/Dependabot/secret scanning.

### OP-19 — Monitoramento externo e alertas (`PENDENTE DE DECISÃO HUMANA`)

- **O que já existe no código (auditado em 16/12/2026):**
  - `GET /api/health` público e mínimo (`{"status":"ok"}` ou
    `{"status":"degraded"}`, HTTP 200/503, `no-store`), sem expor variáveis
    ou configuração; verifica banco/conexão e devolve `503` se degradado.
  - `audit()` grava `AuditLog` e nunca derruba a operação; há ações auditadas
    para pagamentos (`payment.pix_order_created`, `payment.webhook_failed`,
    `payments.reconciliation_run`), assinatura (`subscription.*`),
    autenticação (`auth.*`) e IA (`ai.*`, envio, bloqueios, erro do provedor,
    execução/recusa de ferramentas).
  - Logs atuais são `console.error`/`console.warn` estruturados por prefixo
    (`[cron/payments]`, `[mp/webhook]`, `[ai]`, `[billing]`, `[gmail/...]`,
    `[forgot-password]`, `[health]`, `[app-error]`), com detalhes truncados e
    sem tokens/senhas. O webhook audita falhas (`payment.webhook_failed` com
    `topic`/`resourceId`/`transient`/`status`); o envio de e-mail loga
    `[gmail/password-reset] envio recusado` com status/detalhe truncado.
- **O que não existe:** logger/monitoramento dedicado, alertas automáticos
  (e-mail/Slack/etc.), agregação de erros ou painel de status detalhado.
  Com o plano Hobby, também não há alerta nativo de falha do cron.
- **Decisão humana:** configurar um monitor de uptime externo (gratuito) em
  `GET /api/health` com alerta em `503`, revisar periodicamente os logs da
  Vercel (prefixos acima) e consultar `AuditLog` para `payment.webhook_failed`
  em caso de cobrança não liberada. Nada foi contratado nem configurado nesta
  missão.

## 5. Banco de dados, backup e dados de teste

### OP-13 — Backup de longo prazo e restauração (`PENDENTE DE DECISÃO HUMANA`)

- **Estado real (Neon, consulta somente leitura em 15/12/2026):**
  - Production `manageone` (`patient-dew-33597699`, branch `main`): 10 MB,
    PostgreSQL 18.7, 16 migrações aplicadas, 32 tabelas, 0 constraints não
    validadas.
  - Sandbox `manageone-sandbox` (`green-cloud-51888815`, branch `production`):
    11 MB, 16 migrações aplicadas (há 1 registro antigo de tentativa falha
    `20261214235000_gmail_mailbox` com `rolled_back_at` preenchido — histórico
    benigno, não removido).
  - `history_retention_seconds = 21600` (6 horas) nos dois projetos: a janela
    de Point-in-Time Recovery nativa do Neon é curta.
  - Existem branches de backup pontuais: `backup-prod-20261215` e
    `backup-sandbox-20261215`; não há rotina automática de dump para fora do
    Neon.
- **Plano gratuito recomendado (sem contratar nada):** dump lógico periódico
  com `pg_dump --format=custom`, cifrado e armazenado em local privado
  escolhido pela responsável (ex.: pasta sincronizada/criptografada ou
  unidade externa), com teste de restauração trimestral. Procedimento
  completo, RPO/RTO e comandos em
  [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md).
- **Teste técnico executado em 16/12/2026 (sem tocar Production):** exportação
  lógica do Neon sandbox (31 tabelas, 336 linhas, 67 FKs, 114 índices) cifrada
  com AES-256-GCM + SHA-256, restaurada em branch descartável migrada
  (16 migrações) com 0 linhas órfãs, contagens e hashes idênticos, rejeição de
  adulteração/senha errada e restauração total em ~2,5 s; branch e dump
  temporários removidos. Detalhes em
  [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7. Os scripts da VPS
  também foram corrigidos (PR #26).
- **Decisão humana:** frequência do dump, local de guarda e se vale contratar
  retenção maior no Neon no futuro.
- **Auditoria do Neon somente leitura (16/12/2026, sessão
  `TRANSACTION READ ONLY`, nada alterado):**
  - Production (`patient-dew-33597699`, branch `main`): PostgreSQL 18.7,
    10,13 MB, 16 migrações ok, 32 tabelas, 67 FKs, 0 não validadas,
    114 índices, 0 índices inválidos, 0 RLS, 1 conexão,
    `max_connections=112`, extensão só `plpgsql`; papel atual
    `rolsuper=false`, `rolcreatedb=true`, `rolcreaterole=true`,
    `rolbypassrls=true`.
  - Sandbox (`green-cloud-51888815`, branch `production`): PostgreSQL 18.7,
    10,84 MB, 17 registros em `_prisma_migrations` (16 ok + 1 `rolled_back`
    `20261214235000_gmail_mailbox`), 32 tabelas, 67 FKs, 114 índices,
    `max_connections=901`.
  - Ambos: **33 FKs sem índice de cobertura** (ex.: `Appointment(serviceId)`,
    `Quote(customerId)`, `Payment(subscriptionId)→Subscription`,
    `Payment(confirmedById)→User`), **0 grupos de índices duplicados**;
    índices não-únicos com `idx_scan=0`: 43 em Production e 34 no sandbox
    (estatísticas ainda novas); `current_setting('ssl')` reportou `"off"` na
    sessão do `pg` (observação a confirmar com `sslmode=verify-full`; a
    conexão não foi alterada).
  - Projetos: `history_retention_seconds=21600` (6 h) nos dois,
    `allowed_ips=[]`, `protected_branches_only=false`,
    `block_public_connections=false`, `enable_logical_replication=false`,
    `hipaa=false`; autoscaling de Production `0.25/0.25 CU`, sandbox
    `0.25/2 CU`; `suspend_timeout_seconds=0`; branches principais
    `protected=false`. Branches: Production `main`,
    `preview-manageone-pr5-20261215`, `backup-prod-20261215`,
    `verify-manageone-prod-migrations-20261215`; sandbox `production`,
    `backup-sandbox-20261215`.
  - **Avaliação:** índices sem cobertura e `idx_scan=0` são higiene de
    performance (não bloqueiam backup nem lançamento); com o volume atual
    (~336 linhas no sandbox) o benchmark não mostrou gargalo. Qualquer criação
    ou remoção de índice exige migration e decisão humana; nada foi aplicado.

### OP-14 — Restrição de rede do Neon (`PENDENTE DE DECISÃO HUMANA`)

- `allowed_ips` está vazio e `block_public_connections = false` nos dois
  projetos: qualquer cliente com a connection string pode conectar. A
  proteção principal continua sendo o segredo da connection string.
- O papel atual tem `rolbypassrls=true` (padrão do Neon) e não há RLS nas
  tabelas; o isolamento entre empresas depende do código da aplicação
  (coberto por testes multi-tenant).
- **Recomendação:** avaliar restrição de IP/private networking no Neon — em
  serverless (Vercel) isso exige configuração compatível; não foi alterado
  para não quebrar o acesso de Production/Preview.

### OP-15 — Fixtures do Neon Sandbox (`PENDENTE DE DECISÃO HUMANA`)

- Existem 7 usuários de teste com e-mails `pv20261215.{admin,ativa,funcionario,sem,pendente,outra,sim}@manageone.test`
  e empresas/negócios associados, 1 `GmailMailbox` de fixture e 1
  `Payment` PENDENTE — usados na validação funcional do Preview.
- **Regra da missão:** **não apagar**. A limpeza futura depende de decisão
  humana; o Neon mantém também a branch `backup-sandbox-20261215`.

## 6. Validações que exigem ambiente real

### OP-16 — Teste real de e-mail em Production (`BLOQUEADO POR SEGURANÇA` até OP-01/OP-02)

- Depois de configurar Gmail/SMTP em Production: sair e usar “Esqueci minha
  senha” para uma conta cujo e-mail você acessa; confirmar recebimento,
  remetente, link `/redefinir-senha`, troca de senha e invalidação de sessões
  antigas; conferir `GmailMailbox.encryptedRefreshToken` com prefixo `v2.`
  (AES-256-GCM) e ausência de tokens em logs. Checklist detalhado em
  [`docs/GMAIL.md`](GMAIL.md).

### OP-17 — Validação de cobrança real Mercado Pago (`BLOQUEADO POR SEGURANÇA`)

- Depende de OP-06 e de autorização expressa da responsável. Validar **primeiro
  em sandbox/teste** e só depois em produção:
  1. Pix gerado → pagamento → webhook → ativação de assinatura nos 30 dias;
  2. “Já paguei — verificar agora” concilia sem duplicar período;
  3. Cartão recorrente → primeira cobrança aprovada → renovação mensal;
  4. Cancelamento mantém acesso até `currentPeriodEnd`;
  5. Recusa/expiração não libera acesso;
  6. Reenvio de webhook e cron concorrente não estendem período duas vezes;
  7. `401` sem assinatura, `503` sem secret, flags desligadas → tela informa
     indisponibilidade.
- **Nesta missão:** nenhuma cobrança real, nenhum pagamento real e nenhuma
  alteração de configuração financeira foram feitos.

## 7. O que já está concluído e validado (não é pendência)

- **Código e testes locais (16/12/2026):** na `sandbox/mercadopago`
  (`f91a9cf`), `npm test` → 37 arquivos / **452 testes**; no branch da PR #24
  (`fix/login-grace-access-rule`, commit `74ffb30`), 37 arquivos /
  **457 testes** (novos testes de `hasModuleAccess`, da regressão `VENCIDA`
  dentro da carência e da tela de assinatura); no branch da PR #27
  (`test/cron-reconciliation-coverage`, `711672f`), 38 arquivos /
  **471 testes** (19 testes novos do cron); no branch da PR #28
  (`test/ai-service-coverage`, `bba6656`), 38 arquivos / **484 testes**
  (32 testes novos da IA com mocks, sem chamadas pagas). `tsc --noEmit` e
  `npm run lint` verdes em todos. Ainda no branch da PR #24 (commit `66c4fa3`),
  também foram verdes `npx prisma validate`, `npm run build` e
  `npm audit --audit-level=high` (0 vulnerabilidades). A PR #29
  (`feat/launch-checklist`, `5f9348a`) mantém a base de 452 testes no branch
  (o script `.mjs` do checklist é validado por `node --check`, harness e
  `--tests --build`).
- **CI:** PR #23 mergeada em `f91a9cf` com `validate`, CodeQL e Analyze verdes;
  PRs #24 a #28 com `validate`, CodeQL e Analyze verdes (abertas para revisão,
  não mergeadas); PR #29 com o alerta CodeQL de clear-text logging corrigido
  em `5f9348a` e checks reconferidos após o push.
- **GitHub (16/12/2026, auditoria somente leitura + endurecimentos
  permitidos):** CodeQL 0 abertos; secret scanning 0 abertos; secret scanning
  e push protection ativos; Dependabot + security updates ativos; 24 alertas
  Dependabot abertos da `main` antiga (superseded pela PR #22);
  `delete_branch_on_merge=true` aplicado; `allowed_actions=selected` (ações do
  GitHub/verificadas), permissão padrão `read`; `main` e `sandbox/mercadopago`
  protegidas com PR + `validate` strict + enforce_admins; flags de padrões
  não-provedor/validity checks permanecem `disabled` (limitação de conta/plano
  — ver OP-18).
- **Preview:** validação funcional no commit `10ab7c7` (HTTP 152/152, UI
  43/43, fluxo do simulador de assinatura e limpeza) registrada em
  [`docs/VALIDACAO-FUNCIONAL-PREVIEW.md`](VALIDACAO-FUNCIONAL-PREVIEW.md);
  bypass temporário revogado e proxy encerrado.
- **Preview da PR #24 (16/12/2026):** o branch `fix/login-grace-access-rule`
  foi implantado em Preview isolada com `SUBSCRIPTION_GRACE_DAYS=5` apenas no
  deployment (`dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` em `66c4fa3` e
  `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` em `74ffb30`) e validado com dados
  fictícios `pr24.*` no Neon sandbox: login, painel, `/assinatura` e guards de
  módulo nos cenários ativa, carência, fora da carência, vencida, cancelada,
  suspensa, pendente e sem período, além de funcionário com módulo restrito e
  `next` seguro. A primeira execução (47/48) encontrou divergência na tela
  `/assinatura` para `VENCIDA` dentro da carência; a correção `74ffb30` alinhou
  a tela a `hasModuleAccess` e a execução final passou **49/49**. Registro
  completo no `docs/VALIDACAO-FUNCIONAL-PREVIEW.md` do branch da PR #24.
  Fixtures `pr24.*` removidas do sandbox (7 usuários `pv20261215.*`
  preservados) e bypass temporário revogado (0 bypasses; SSO mantido).
- **Neon (somente leitura, 15 e 16/12/2026):** Production e sandbox com 16
  migrações aplicadas; índices de `Payment` (8), `Subscription` (6),
  `WebhookEvent` (5), `PaymentReconciliationCursor` (1) e `Session` (4)
  presentes; 0 constraints não validadas; 114 índices, 0 inválidos, 0 grupos
  duplicados. A auditoria de 16/12/2026 (sessão `READ ONLY`) levantou 33 FKs
  sem índice de cobertura, `idx_scan=0` em 43 (Production) e 34 (sandbox)
  índices não-únicos, `history_retention_seconds=21600`, `allowed_ips` vazio,
  `rolbypassrls=true` e `ssl` observado `off` na sessão do `pg` — detalhes na
  OP-13. Nenhuma migration, escrita ou exclusão foi executada.
- **Backup/restauração (16/12/2026):** rotina técnica validada com dados
  fictícios/sandbox e branch descartável (ver
  [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7): 31 tabelas,
  336 linhas, 67 FKs, 0 órfãos, hashes idênticos, criptografia autenticada
  rejeitando adulteração/senha errada, restauração total em ~2,5 s; sem
  envolver Production. Correções nos scripts da VPS na PR #26 (`cf7b543`,
  checks verdes).
- **Testes novos da missão 2:** `tests/cron-payments-route.test.ts` (19
  testes; PR #27) cobre auth por `CRON_SECRET` (503 sem segredo, 401 com
  credencial errada, Bearer/`x-cron-secret`), recorrência, cursor Pix
  (avanço só após lote, compare-and-set), expiração e falhas; e
  `tests/ai-service.test.ts` (32 testes; PR #28) cobre `askAi`, política
  (prompt injection, cross-tenant, segredo), limites/cota, concorrência,
  histórico, timeout, 429/5xx, JSON inválido, redação de segredos, guarda de
  saída e isolamento — tudo com mocks, sem chamadas pagas.
- **Performance (benchmark local isolado, 16/12/2026):** `EXPLAIN (ANALYZE,
  BUFFERS)` + 5 execuções de 19 consultas representativas no Neon **sandbox**
  somente leitura (`SELECT 1` ~13,9 ms de round-trip; planos de execução
  0,03–1,73 ms; medianas 13,6–16,4 ms dominadas pela rede; planos usando
  índice, com Seq Scan apenas em tabelas minúsculas). Volume atual: `AuditLog`
  113, `CompanyModule` 56, `Session` 46, `Payment` 22. Build de produção
  (`npm run build` na sandbox): `Compiled successfully in 7.6s`, First Load JS
  compartilhado 103 kB, rotas dinâmicas ~103–121 kB (`/assinatura` 128 kB,
  `/cadastro` e `/onboarding` 143–144 kB), único aviso `package.json#prisma`
  depreciado (Prisma 7). **Nenhum gargalo comprovado no volume atual; nenhuma
  correção de performance foi aplicada.**
- **Checklist automatizado (PR #29, `5f9348a`):** `node
  scripts/launch-checklist.mjs` (ou `npm run checklist:launch`) valida, sem
  imprimir valores e sem alterar nada, variáveis obrigatórias (formato,
  CNPJ/CPF, URL, segredo do cron etc.), provedor de e-mail, documentos
  legais, banco/migrações/FKs, webhook, cron, health, higiene local de
  segurança, testes (`--tests`) e build (`--build`); `--online` faz GET no
  health, testa webhook sem assinatura e cron sem credencial (401), sem
  chamar com segredo real. Estados `AUSENTE`/`PRESENTE`/`VALIDADO`/`FALHA`/
  `PULADO`. Validado com env fictício + servidor HTTP mock + banco sandbox
  somente leitura (`VAZAMENTOS=[]`), `--tests --build` (452 testes, typecheck,
  lint e build; exit 0) e `--json`.
- **Monitoramento (auditoria, sem alteração de código):** `/api/health`
  mínimo, `AuditLog` via `audit()`, logs estruturados por prefixo; não há
  logger dedicado nem alertas automáticos — decisão humana registrada na
  OP-19.
- **Organização do repositório:** 24 branches remotas (22 além de `main` e
  `sandbox/mercadopago`): 9 já ancestrais + 5 de PRs antigas + 8 de PRs
  abertas; `delete_branch_on_merge=true`; nada apagado — ver OP-12.
- **Produção intocada:** o deployment de Production permanece
  `dpl_4bCeYsaRAUNjBmzQvbuTw9MkhmRd` (`https://manageone-six.vercel.app`,
  Ready). Nenhum deploy em Production, nenhuma alteração de env de Production
  (variáveis apenas conferidas por nome/escopo), nenhuma migration em
  Production, nenhuma rotação de segredo, nenhuma cobrança/pagamento real e
  nenhuma mensagem comercial.

## 8. Relacionados

- [`docs/LANCAMENTO.md`](LANCAMENTO.md) — checklist de lançamento
- [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) — Mercado Pago, webhooks, conciliação e ativação segura
- [`docs/GMAIL.md`](GMAIL.md) — procedimento operacional da caixa Gmail central
- [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) — backup, restauração e RPO/RTO
- [`docs/PREVIEW.md`](PREVIEW.md) — Preview isolada e proteção de acesso
- [`docs/TESTES.md`](TESTES.md) — suíte automatizada e último resultado
- [`docs/RELATORIO-PROGRESSO-MISSAO2.md`](RELATORIO-PROGRESSO-MISSAO2.md) — relatório consolidado da missão 2 (14 tópicos)
