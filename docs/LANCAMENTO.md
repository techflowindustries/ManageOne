# Checklist de lançamento — ManageOne

Estado de referência: 16/12/2026 (horário de São Paulo). A branch
`sandbox/mercadopago` está atualizada até `d63ec2a`: PRs #29 (checklist) e
#30 (documentação da missão 2, incluindo o conteúdo da #25) foram integradas
**somente à sandbox**. PR #31 (auditoria final do Mercado Pago) segue em revisão
e ainda não foi integrada. A `main` permanece em `ff36a21`, com PR #22 aberta;
PR #24 (correção da carência no login) também segue aberta. As PRs #26–#28
continuam pendentes de revisão. Este documento lista o que foi verificado no
código/infraestrutura e o que **depende de decisão ou ação humana** antes de
abrir ao público. Nenhuma cobrança real, deploy em Production, migração em
Production ou alteração de credenciais foi feita nesta etapa.

## 1. Bloqueadores para abrir ao público

| Item | Estado | Quem resolve |
| --- | --- | --- |
| Atualizar `main` com a `sandbox/mercadopago` | PR #22 aberta e `CLEAN` (188 arquivos/100 commits); **merge não autorizado nesta missão** | Responsável / revisão humana |
| Revisar/mergear a PR #24 (correção da carência no login) | Aberta (`0993b94`, 10 arquivos), checks `validate`/CodeQL/Analyze verdes; validada em Preview isolada em 16/12/2026 (**49/49**) com a correção da tela `/assinatura` (`74ffb30`); não mergeada | Revisão humana |
| PRs #26–#28 (scripts de backup da VPS, testes de cron e IA) | Abertas; aguardam revisão | Revisão humana |
| PR #31 (auditoria final Mercado Pago R5/R7) | Aberta; reconciliação documental e CI após atualização ainda pendentes | Revisão humana |
| Recuperação de senha em Production (Gmail ou SMTP) | Nenhum provedor configurado em Production (`GMAIL_*`, `SMTP_*`, `SUPPORT_EMAIL` ausentes, verificado por nome em 15/12/2026) — “Esqueci minha senha” não envia e-mail; procedimento em [`docs/GMAIL.md`](GMAIL.md) | Responsável |
| Dados legais (`LEGAL_COMPANY_NAME`, `LEGAL_CNPJ`, `LEGAL_ADDRESS`) | Ausentes em Production; páginas legais exibem marcadores e aviso de rascunho | Responsável + revisão jurídica |
| Cobrança Mercado Pago validada em sandbox/real | Preview funcional concluída; auditoria R5/R7 implementada na PR #31, ainda não integrada; nenhum pagamento real foi executado | Responsável |
| Entrega do webhook de Production comprovada | Webhook cadastrado e segredo conferido; painel ainda sem entrega comprovada. Investigar aplicação/ambiente, URL, tópicos, evento e resultado de simulação/reenvio. Flags locais não explicam painel externo vazio | Responsável |
| Conciliação diária comprovada em Production | Cron `0 6 * * *` configurado; falta comprovar execução `200` em Cron Jobs/logs e `AuditLog payments.reconciliation_run` | Responsável |
| Plano da Vercel | Hobby é para uso não comercial; produto pago exige plano compatível | Responsável |
| Backup/monitoramento do Neon e alertas de erro | Retenção nativa do Neon = 6h; existem branches pontuais `backup-prod-20261215`/`backup-sandbox-20261215`; a rotina de restauração foi validada tecnicamente em branch descartável em 16/12/2026 (sem Production) e os scripts da VPS foram corrigidos (PR #26), mas **não há dump automático de Production para fora do Neon** — ver [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) | Responsável |
| `SUPPORT_EMAIL` / `SUPPORT_WHATSAPP` reais | `SUPPORT_EMAIL` ausente em Production; `SUPPORT_WHATSAPP` ausente | Responsável |
| Revisão jurídica dos textos e da política de privacidade/cancelamento | Textos refletem o produto atual; revisão humana pendente | Responsável / jurídico |

## 2. Atualização da `main` (sem merge automático)

- A `main` é ancestral direta da `sandbox/mercadopago` (0 commits exclusivos),
  então a atualização por PR é fast-forward, sem conflitos e sem descarte de
  histórico.
- Não mergear as PRs Dependabot #14 (nodemailer) e #15 (postcss + next 16.5.2
  major) na `main` antiga: a sandbox já traz `nodemailer ^10.6.7`, override de
  `postcss ^8.5.35` e `next 15.5.29` com `npm audit` limpo. Atualizar `main`
  pelo PR de release resolve os alertas sem pular o Next para a versão major.
- O CI `validate` roda em PRs para `main` (`npm ci`, audit, Prisma validate,
  migrations em PostgreSQL descartável, constraints de vínculo por empresa, teste
  de concorrência de ativação, typecheck, lint e testes).
- A PR #24 corrige a divergência do login (carência de
  `SUBSCRIPTION_GRACE_DAYS`) centralizando a regra em `hasModuleAccess`
  (login, guards, shell, tela `/assinatura` e tela admin da empresa). Foi
  validada em Preview isolada em 16/12/2026 (49/49 asserções, commit
  `74ffb30`) e está aberta em `0993b94`; após o merge, rodar novamente
  `npm test`/checks antes do deploy. Ela não foi mergeada nesta missão.
- As 16 migrações **já estão aplicadas** no banco de produção e no sandbox
  (verificado em 15/12/2026: 16 aplicadas, 0 pendentes); ainda assim, conferir
  `npx prisma migrate status` antes do deploy.

## 3. Gmail em Production (conta `manageone.servicess@gmail.com`)

A caixa central é o caminho preferido para “Esqueci minha senha” (envio) e para
a Caixa de entrada do admin. Em 15/12/2026 as quatro variáveis `GMAIL_*`
existem apenas no escopo Preview (por nome) e **não** existem em Production;
`GmailMailbox = 0` no banco de Production. Procedimento operacional completo em
[`docs/GMAIL.md`](GMAIL.md). Passos para a responsável:

1. **Google Cloud Console** (com a conta `manageone.servicess@gmail.com`):
   - criar/selecionar um projeto;
   - ativar a **Gmail API** (APIs & Services → Library → Gmail API → Enable);
   - configurar a **OAuth consent screen** (tipo External; nome exibível
     “ManageOne”; e-mail de suporte e e-mail do desenvolvedor
     `manageone.servicess@gmail.com`);
   - adicionar os escopos `https://www.googleapis.com/auth/gmail.readonly` e
     `https://www.googleapis.com/auth/gmail.send`;
   - enquanto o app estiver em modo **Testing**, adicionar
     `manageone.servicess@gmail.com` em **Test users**. Atenção: no modo Testing
     o Google expira refresh tokens de usuários externos após **7 dias**; ao
     terminar os testes, publique o app (Publish app) para o token não expirar
     semanalmente. Isso é uma decisão sua; verifique o que o Google exigir para
     o escopo restrito (se houver verificação), pois o único usuário que conecta
     a caixa é administrador da plataforma.
2. **Credenciais OAuth** (APIs & Services → Credentials → Create credentials →
   OAuth client ID → Web application):
   - Authorized redirect URI:
     `https://<SEU_DOMINIO_DE_PRODUCAO>/api/admin/gmail/callback`;
   - guarde Client ID e Client Secret apenas no cofre/painel da Vercel.
3. **Variáveis na Vercel (escopo Production, nunca no Git nem no chat):**
   - `GMAIL_CLIENT_ID`
   - `GMAIL_CLIENT_SECRET`
   - `GMAIL_REDIRECT_URI` (a mesma URL cadastrada no Google, sem barra final)
   - `GMAIL_TOKEN_ENCRYPTION_KEY` — 32 bytes aleatórios em Base64. Gerar sem
     imprimir no relatório, por exemplo com `openssl rand -base64 32` no seu
     terminal e colar direto no painel da Vercel.
4. **Publicar** a versão que lê essas variáveis (somente com autorização —
   nenhum deploy em Production foi feito nesta etapa).
5. **Conectar**: entrar como administrador da plataforma em `/admin/email`,
   clicar em **Conectar Gmail da plataforma**, autenticar com
   `manageone.servicess@gmail.com` e aceitar **os dois escopos** (leitura e
   envio). O retorno esperado é “Caixa Gmail conectada à plataforma”.
6. **Teste real de recebimento** (obrigatório antes de considerar pronto):
   - em `/admin/email`, confirmar a caixa conectada e a lista da Caixa de
     entrada;
   - sair e usar “Esqueci minha senha” para uma conta cujo e-mail você acessa;
   - confirmar que o e-mail chega, que o remetente é a caixa conectada e que o
     link abre `/redefinir-senha`, redefine a senha e invalida as sessões
     antigas;
   - conferir no banco que o refresh token está cifrado (prefixo `v2.`) e que
     nenhum log contém tokens.
7. **Alternativa temporária (SMTP):** configurar `SMTP_HOST`, `SMTP_PORT`,
   `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` em Production faz o fallback de
   recuperação funcionar sem Gmail; não habilita a leitura da Caixa de entrada.

Enquanto não houver Gmail conectado nem SMTP, “Esqueci minha senha” mantém
resposta genérica e não envia nada (não há simulação).

## 4. Mercado Pago — ordem segura de ativação

O banco de produção já tem as 16 migrações aplicadas (15/12/2026). No escopo
Production da Vercel existem, por nome, `MERCADOPAGO_ENV`,
`MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_PUBLIC_KEY`,
`MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_PIX_ORDERS_ENABLED`,
`MERCADOPAGO_CARD_RECURRING_ENABLED` e `CRON_SECRET`; os valores não foram
lidos nesta missão. Não existem em Production `MERCADOPAGO_CARD_ONEOFF_ENABLED`,
`MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` e `SUBSCRIPTION_GRACE_DAYS`. Antes
de cobrar de verdade:

1. Confirmar no painel do Mercado Pago que as credenciais são da **aplicação de
   produção** (não misturar com a de teste) e que `MERCADOPAGO_ENV=production`.
2. No painel do Mercado Pago, webhook `https://<DOMINIO>/api/webhooks/mercadopago`
   com os quatro tópicos: `orders`, `payment`, `subscription_preapproval`,
   `subscription_authorized_payment`.
3. Conferir nos logs se o cron diário do `vercel.json`
   (`GET /api/cron/payments`) retorna `200` (o `CRON_SECRET` existe em
   Production por nome); opcionalmente configurar um agendador externo horário
   com `Authorization: Bearer <CRON_SECRET>`.
4. Decidir `SUBSCRIPTION_GRACE_DAYS` (sugestão 3 dias; padrão 0) e se
   `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL=true` é necessário para receber
   eventos de Assinaturas (validar em teste antes).
5. Confirmar o estado das flags no painel da Vercel (valores não lidos nesta
   missão) e ligá-las **uma por vez**, testando em sandbox primeiro:
   `MERCADOPAGO_PIX_ORDERS_ENABLED`, depois
   `MERCADOPAGO_CARD_RECURRING_ENABLED`. `MERCADOPAGO_CARD_ONEOFF_ENABLED`
   não existe em Production e só deve ser ligada se o cartão avulso for usado.
6. Validar ponta a ponta (em ambiente de teste, nunca cobrando valores reais
   sem autorização): Pix gerado → pagamento → webhook → ativação; cartão
   recorrente → primeira cobrança aprovada → renovação; cancelamento mantendo
   acesso até o fim do período; recusa/expiração não libera acesso; reenvio de
   webhook não estende período duas vezes.
7. A conta Mercado Pago precisa estar aprovada para **Assinaturas**.
8. Rollback: desligar as flags interrompe novas cobranças; assinaturas já
   criadas no provedor precisam ser canceladas em `/assinatura` ou no painel.

## 5. Verificações técnicas já executadas (15 e 16/12/2026)

- `vitest run`: 37 arquivos / 452 testes aprovados na `sandbox/mercadopago`
  (`f91a9cf`); 37 arquivos / **457 testes** no branch da PR #24
  (`fix/login-grace-access-rule`, `74ffb30`), com a regressão de
  `hasModuleAccess`, o caso `VENCIDA` dentro da carência e a verificação da
  tela de assinatura; 38 arquivos / **471 testes** no branch da PR #27
  (`711672f`, 19 testes novos de `cron-payments-route`) e 38 arquivos /
  **484 testes** no branch da PR #28 (`bba6656`, 32 testes novos de
  `ai-service` com mocks). O branch da PR #29 (`5f9348a`, checklist) mantém a
  base de 452 testes.
- `tsc --noEmit` e `npm run lint`: OK nos branches das PRs #24, #27, #28 e
  #29; `npx prisma validate`, `npx prisma generate` e `npm run build`: OK no
  commit `66c4fa3` e reexecutados na sandbox em 16/12/2026 (`Compiled
  successfully in 7.6s`, First Load JS compartilhado 103 kB). A CI `validate`
  da `sandbox/mercadopago` cobre audit, Prisma validate, typecheck, lint e
  testes.
- `npm audit --audit-level=high`: 0 vulnerabilidades (sandbox e branch da PR
  #24).
- CI: PR #23 mergeada em `f91a9cf` com `validate`, CodeQL e Analyze verdes;
  PR #24 (`0993b94`, aberta) com `validate`, CodeQL e Analyze verdes.
- Neon (somente leitura, sem escrita/migração/exclusão):
  - Production `manageone` (`patient-dew-33597699`, branch `main`):
    PostgreSQL 18.7, 10 MB, 16 migrações aplicadas (0 pendentes), 32 tabelas,
    0 constraints não validadas, 13 FKs para `Membership` validadas; índices
    `Payment` 8, `Subscription` 6, `WebhookEvent` 5,
    `PaymentReconciliationCursor` 1, `Session` 4; contagens: `Company` 1,
    `User` 1, `Membership` 1, `Session` 4, `Subscription` 1, `Payment` 1,
    `WebhookEvent` 0, `PaymentReconciliationCursor` 0, `GmailMailbox` 0,
    `AuditLog` 45, `AiUsage` 1; assinaturas órfãs 0.
  - Sandbox `manageone-sandbox` (`green-cloud-51888815`, branch
    `production`): 11 MB, 16 migrações aplicadas (+ 1 registro antigo
    `20261214235000_gmail_mailbox` com `rolled_back_at`), 32 tabelas,
    constraints validadas; contagens: `Company` 8, `User` 10, `Membership` 9,
    `Session` 43, `Subscription` 7, `Payment` 22, `WebhookEvent` 1,
    `GmailMailbox` 1, `AuditLog` 113, `DataRequest` 2, `SupportTicket` 2,
    `Appointment` 3, `Customer` 4, `Quote` 2, `WorkOrder` 2; **7 usuários das
    fixtures `pv20261215…` preservados**.
  - `history_retention_seconds = 21600` (6h) nos dois projetos; branches
    pontuais `backup-prod-20261215` e `backup-sandbox-20261215` presentes.
- GitHub (auditado em 16/12/2026): secret scanning e push protection ativos,
  Dependabot + security updates ativos, CodeQL default setup ativo,
  `main` e `sandbox/mercadopago` protegidas com PR + check `validate` strict +
  enforce admins; CodeQL e secret scanning com 0 alertas abertos; 24 alertas
  Dependabot abertos referem-se ao `package-lock.json` da `main` antiga
  (superseded pela PR #22); PRs #14/#15 não alteradas. **Aplicado:**
  `delete_branch_on_merge=true`; Actions com `allowed_actions=selected` (ações
  do GitHub/verificadas) e permissão padrão `read`. **Não foi possível
  habilitar** `secret_scanning_non_provider_patterns` e
  `secret_scanning_validity_checks` (PATCH HTTP 200, mas permanecem
  `disabled` — limitação de conta/plano; OP-18). O alerta CodeQL de
  clear-text logging gerado pelo script do checklist (PR #29) foi corrigido em
  `5f9348a`. Nada foi apagado nem mergeado.
- **Neon — auditoria somente leitura em 16/12/2026 (sessão READ ONLY):**
  Production com PostgreSQL 18.7, 10,13 MB, 16 migrações ok, 32 tabelas,
  67 FKs, 0 não validadas, 114 índices, 0 inválidos, 0 RLS, `max_connections`
  112; sandbox com PG 18.7, 10,84 MB, 17 registros (16 ok + 1 `rolled_back`),
  32 tabelas, 67 FKs, 114 índices, `max_connections` 901. Ambos: 33 FKs sem
  índice de cobertura, 0 grupos de índices duplicados, `idx_scan=0` em 43
  (Production) / 34 (sandbox) índices não-únicos, `history_retention_seconds`
  21600, `allowed_ips` vazio, `rolbypassrls=true`; `ssl` observado `off` na
  sessão do `pg` (a confirmar com `sslmode=verify-full`). Nada foi alterado.
- **Performance (benchmark local isolado em 16/12/2026, banco sandbox somente
  leitura):** `SELECT 1` ~13,9 ms (rede); planos de 19 consultas
  representativas em 0,03–1,73 ms; medianas 13,6–16,4 ms dominadas pela rede;
  índices usados, Seq Scan apenas em tabelas minúsculas. Build de produção com
  First Load JS compartilhado de 103 kB. **Nenhum gargalo comprovado no volume
  atual; nenhuma alteração de performance aplicada.** Não houve teste de carga
  nem benchmark em Production.
- **Checklist automatizado (PR #29, `5f9348a`):** `npm run checklist:launch`
  (`scripts/launch-checklist.mjs`) valida sem imprimir valores: variáveis
  obrigatórias e formato (CNPJ/CPF, URL, `CRON_SECRET`, flags), e-mail,
  documentos legais, banco/migrações/FKs, webhook, cron, health, higiene local
  de segurança, testes (`--tests`) e build (`--build`); `--online` testa
  health, webhook sem assinatura e cron sem credencial (401), sem usar o
  segredo real. Validado com env fictício + servidor HTTP mock + banco sandbox
  somente leitura (`VAZAMENTOS=[]`), `--tests --build` (452 testes, typecheck,
  lint, build; exit 0) e `--json`.
- **Monitoramento (auditoria):** `/api/health` mínimo, `AuditLog` via
  `audit()`, logs estruturados por prefixo (`[cron/payments]`, `[mp/webhook]`,
  `[gmail/...]`, `[ai]`, `[forgot-password]`, `[health]`, `[app-error]`);
  não há logger dedicado nem alertas automáticos — decisão humana na OP-19.
- Preview: validação funcional no deployment do commit `10ab7c7`
  (`dpl_98NLoBBXoDX6LnK4V3NfN4deieiT`) — HTTP 152/152, UI 43/43 e fluxo do
  simulador — registrada em
  [`docs/VALIDACAO-FUNCIONAL-PREVIEW.md`](VALIDACAO-FUNCIONAL-PREVIEW.md);
  bypass temporário revogado e proxy encerrado.
- Preview da PR #24 (16/12/2026): dois deployments do branch
  `fix/login-grace-access-rule` com `SUBSCRIPTION_GRACE_DAYS=5` apenas no
  deployment — `dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` (`66c4fa3`) e
  `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` (`74ffb30`) — validados com fixtures
  fictícias `pr24.*` no Neon sandbox: primeira execução 47/48, correção da
  divergência de `VENCIDA` na tela `/assinatura` (`74ffb30`) e execução final
  **49/49** (login, painel, `/assinatura`, guards de módulo, funcionário
  restrito e `next` seguro). Fixtures `pr24.*` removidas, 7 usuários
  `pv20261215.*` preservados e bypass temporário revogado (0 bypasses, SSO
  ativo). Registro completo no `docs/VALIDACAO-FUNCIONAL-PREVIEW.md` do branch
  da PR #24.
- Backup/restauração (16/12/2026): teste técnico com o Neon sandbox e branch
  descartável — 31 tabelas, 336 linhas, 67 FKs, 114 índices, 0 linhas órfãs,
  hashes idênticos, criptografia AES-256-GCM rejeitando adulteração/senha
  errada, restauração total em ~2,5 s; branch descartável e dump temporário
  removidos; Production não envolvida. Scripts da VPS corrigidos na PR #26
  (log sem credencial, `read_env`/`prune` com `pipefail`, limpeza do banco de
  teste). Detalhes em [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7.
- Vercel Production: deployment `dpl_4bCeYsaRAUNjBmzQvbuTw9MkhmRd`
  (`https://manageone-six.vercel.app`) permanece Ready; variáveis do escopo
  Production apenas conferidas por nome/escopo (valores não lidos) e não
  alteradas.
- Produção intocada: nenhum deploy, migração, alteração de variável ou rotação
  de segredo em Production.

## 6. Pendências que não puderam ser executadas nesta etapa

- Validação em Preview do próprio branch de documentação (PR #25): a PR #24
  foi validada em Preview própria em 16/12/2026 (49/49), mas os commits de
  documentação posteriores e este branch alteram somente markdown e não exigem
  novo deployment da aplicação.
- Revisão/merge da PR #22 (release para `main`), PR #24 (fix do login) e
  PR #31 (auditoria final MP) ainda pendentes. PRs #29 e #30 foram integradas
  somente à `sandbox/mercadopago`; a documentação da PR #25 foi incorporada
  pela #30. PRs #26–#28 continuam abertas. As PRs #14/#15 permanecem
  superseded e não foram alteradas. Ver
  [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md) OP-10/OP-11.
- Teste de carga real e benchmark em Production: o benchmark local de
  16/12/2026 foi executado apenas contra o Neon sandbox (somente leitura,
  dados fictícios) e o build foi local; não houve teste de carga nem medição
  em Production.
- Limpeza das branches antigas (OP-12) e ativação das flags de secret
  scanning não-provedor/validity checks (OP-18, limitação de conta/plano) e
  monitoramento externo com alertas (OP-19): decisões humanas.
- Validação em `--online` do checklist contra Production não foi executada
  nesta missão (o modo online foi testado contra servidor HTTP mock local e
  permanece disponível para a responsável rodar em Preview/homologação).
- Teste real de recebimento de e-mail em Production, chamadas pagas de IA e
  cobrança real de Mercado Pago: dependem das credenciais/decisão da
  responsável e, no caso de cobrança, são proibidos nesta missão (OP-16/OP-17).
- Validação real do cron e da IA em Production (variáveis existem por nome):
  conferir logs do cron e testar IA com conta de teste (OP-03/OP-05).
- Backup de longo prazo: o teste técnico de restauração foi executado em
  16/12/2026 (branch descartável, dados fictícios; ver
  [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7), mas o dump
  periódico de Production para guarda externa e o teste trimestral continuam
  dependendo da responsável (OP-13).
- Revisão jurídica e preenchimento de dados empresariais/fiscais (OP-07/OP-08).


## 7. Atualização da auditoria Mercado Pago — R5/R7 (16/12/2026)

A PR #31 adiciona um gate único `MERCADOPAGO_BILLING_READY` para operações de
provedor fora do checkout e no cron. Sem ambiente apto, cancelar, sincronizar,
conciliar e iniciar recorrência não devem consultar nem alterar o provedor.
O cron em Preview retorna `skipped: "preview"` sem acessar banco, provedor ou
auditoria.

As assinaturas simuladas `preview_sim_*` são tratadas localmente para cancelar,
sincronizar e conciliar. Nos webhooks `subscription_authorized_payment` e
`payment`, pode ocorrer um GET inicial do recurso notificado para identificar
a assinatura; depois de reconhecer o vínculo simulado, não consulta
preapproval, não busca cobranças adicionais e não aplica pagamento.

A PR #31 reporta 537 testes aprovados, typecheck, ESLint, Prisma e build
concluídos. A validação do CI precisa ser repetida após a reconciliação desta
branch. Permanecem pendentes a comprovação das entregas do webhook e do cron em
Production e qualquer teste financeiro real, que não foi autorizado nesta
etapa. Nenhuma cobrança, deploy ou alteração em Production foi feita.
