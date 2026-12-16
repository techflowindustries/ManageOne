# Pendências operacionais — ManageOne

Estado de referência: **16/12/2026** (horário de São Paulo), branch
`sandbox/mercadopago` em `f91a9cf` (PR #23 mergeada), `main` em `ff36a21`.
Atualização de 16/12/2026: a PR #24 foi validada em Preview isolada
(49/49 asserções), com correção da tela `/assinatura` no commit `74ffb30`;
ver §7.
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
| OP-03 | `CRON_SECRET` em Production (validar execução do cron) | `CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL` | Responsável |
| OP-04 | `SUPPORT_EMAIL` / `SUPPORT_WHATSAPP` reais | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-05 | IA em Production (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`) | `CONCLUÍDO, MAS NÃO VALIDADO EM AMBIENTE REAL` | Responsável |
| OP-06 | Credenciais/flags do Mercado Pago em Production e validação de cobrança | `PENDENTE DE DECISÃO HUMANA` | Responsável + conta Mercado Pago |
| OP-07 | Dados legais (`LEGAL_COMPANY_NAME`, `LEGAL_CNPJ`, `LEGAL_ADDRESS`) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-08 | Revisão jurídica de termos, privacidade, cancelamento e LGPD | `PENDENTE DE DECISÃO HUMANA` | Responsável / jurídico |
| OP-09 | Plano da Vercel (Hobby não permite uso comercial; cron 1x/dia) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-10 | Revisão/merge das PRs #22 (release `main`) e #24 (fix do login) | `PENDENTE DE DECISÃO HUMANA` | Revisão humana |
| OP-11 | PRs Dependabot #14 e #15 (superseded pela PR #22) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-12 | Limpeza de branches remotas antigas / `delete_branch_on_merge` | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-13 | Backup de longo prazo e teste de restauração do Neon | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-14 | Restrição de rede do Neon (`allowed_ips` vazio) | `PENDENTE DE DECISÃO HUMANA` | Responsável |
| OP-15 | Fixtures `pv20261215…` no Neon Sandbox | `PENDENTE DE DECISÃO HUMANA` (preservadas) | Responsável |
| OP-16 | Validação real de e-mail em Production (após OP-01/OP-02) | `BLOQUEADO POR SEGURANÇA` até configurar provedor | Responsável |
| OP-17 | Validação de cobrança real Mercado Pago (após OP-06) | `BLOQUEADO POR SEGURANÇA` (sem cobranças reais nesta missão) | Responsável |
| OP-18 | Habilitar `secret_scanning_non_provider_patterns` / validity checks | `PENDENTE DE DECISÃO HUMANA` | Responsável |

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
- **Evidência:** `vercel env ls --environment production` (nomes/escopos),
  `src/app/api/cron/payments/route.ts`, `vercel.json`,
  [`docs/PAGAMENTOS.md`](PAGAMENTOS.md) §5.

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
  Production.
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
- **Decisão pendente:** confirmar no painel do Mercado Pago a aplicação de
  produção (credenciais/URL/chave secreta), a aprovação para Assinaturas e se
  as flags de Production devem permanecer como estão até a validação em teste.
  A validação real de cobrança (OP-17) não pode ser executada nesta missão.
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

| PR | Estado em 16/12/2026 | Ação humana |
| --- | --- | --- |
| #22 `main` ← `sandbox/mercadopago` (release) | ABERTA, `CLEAN`, 188 arquivos/100 commits | Revisar e fazer o merge quando aprovado; **não foi mergeada nesta missão** |
| #23 `docs/validacao-funcional-preview-20261215` → `sandbox/mercadopago` | **MERGEADA** em `f91a9cf`; checks verdes | nada a fazer |
| #24 `fix/login-grace-access-rule` → `sandbox/mercadopago` | ABERTA (`0993b94`, `CLEAN`); 10 arquivos; `validate`, CodeQL e Analyze verdes; validada em Preview isolada em 16/12/2026 — 49/49 asserções, com correção da tela `/assinatura` (`74ffb30`) e registro em `docs/VALIDACAO-FUNCIONAL-PREVIEW.md` no próprio branch | Revisar e mergear quando aprovado; **não foi mergeada nesta missão** |

- A `main` local/remota permanece em `ff36a21` — **não foi modificada**.
- Após o merge da #22, a `main` passa a ter `nodemailer ^10.6.7`,
  `postcss 8.5.35` e `next 15.5.29` com `npm audit` limpo.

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
  na `sandbox/mercadopago` retorna **0 vulnerabilidades**.
- **CodeQL e secret scanning:** 0 alertas abertos em 15/12/2026; secret
  scanning e push protection ativos.

### OP-12 — Higiene do repositório (`PENDENTE DE DECISÃO HUMANA`)

- `delete_branch_on_merge` está `false`; há 18 branches remotas, incluindo
  branches `fix/*`/`chore/*` antigas já incorporadas à `sandbox/mercadopago`.
  Recomendação: revisar e apagar apenas as já mergeadas, e ativar a remoção
  automática no GitHub. Nada foi alterado nesta missão.
- Proteções atuais: `main` e `sandbox/mercadopago` exigem PR + check
  `validate` (strict, enforce_admins, sem force push/deletion). Sem rulesets.
  Manter.

### OP-18 — Endurecimento do GitHub (`PENDENTE DE DECISÃO HUMANA`)

- `secret_scanning_non_provider_patterns` e `secret_scanning_validity_checks`
  estão desabilitados. Avaliar habilitar (melhora detecção de padrões
  genéricos/validação de segredos). Não alterado nesta missão.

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

### OP-14 — Restrição de rede do Neon (`PENDENTE DE DECISÃO HUMANA`)

- `allowed_ips` está vazio e `block_public_connections = false` nos dois
  projetos: qualquer cliente com a connection string pode conectar. A
  proteção principal continua sendo o segredo da connection string.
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
  (`fix/login-grace-access-rule`, commit `74ffb30`), `npm test` → 37 arquivos /
  **457 testes** (novos testes de `hasModuleAccess`, da regressão `VENCIDA`
  dentro da carência e da tela de assinatura), com `tsc --noEmit` e
  `npm run lint` verdes. Ainda no branch da PR #24 (commit `66c4fa3`), também
  foram verdes `npx prisma validate`, `npm run build` e
  `npm audit --audit-level=high` (0 vulnerabilidades). Na `sandbox/mercadopago`,
  a CI `validate` (audit, prisma validate, typecheck, lint e testes) e o CodeQL
  estão verdes.
- **CI:** PR #23 mergeada em `f91a9cf` com `validate`, CodeQL e Analyze verdes;
  PR #24 (`0993b94`) com `validate`, CodeQL e Analyze verdes (aberta para
  revisão, não mergeada).
- **GitHub (15/12/2026):** CodeQL 0 abertos; secret scanning 0 abertos;
  proteção de branch ativa em `main` e `sandbox/mercadopago`.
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
- **Neon (somente leitura):** Production e sandbox com 16 migrações
  aplicadas; índices de `Payment` (8), `Subscription` (6), `WebhookEvent` (5),
  `PaymentReconciliationCursor` (1) e `Session` (4) presentes; 0 constraints
  não validadas. Nenhuma migration, escrita ou exclusão foi executada.
- **Backup/restauração (16/12/2026):** rotina técnica validada com dados
  fictícios/sandbox e branch descartável (ver
  [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7): 31 tabelas,
  336 linhas, 67 FKs, 0 órfãos, hashes idênticos, criptografia autenticada
  rejeitando adulteração/senha errada, restauração total em ~2,5 s; sem
  envolver Production. Correções nos scripts da VPS na PR #26.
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
