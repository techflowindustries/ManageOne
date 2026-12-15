# Checklist de lançamento — ManageOne

Estado de referência: 15/12/2026, branch `sandbox/mercadopago` (`8568e0e` + PRs
posteriores de documentação), `main` ainda em `ff36a21`. Este documento lista o
que foi verificado no código/infraestrutura e o que **depende de decisão ou ação
humana** antes de abrir ao público. Nenhuma cobrança real, deploy em Production,
migração em Production ou alteração de credenciais foi feita nesta etapa.

## 1. Bloqueadores para abrir ao público

| Item | Estado | Quem resolve |
| --- | --- | --- |
| Atualizar `main` com a `sandbox/mercadopago` | PR de release aberto para revisão; **merge não autorizado** | Responsável / revisão humana |
| Recuperação de senha em Production (Gmail ou SMTP) | Nenhum provedor configurado em Production (`GMAIL_*`, `SMTP_*`, `SUPPORT_EMAIL` ausentes) — “Esqueci minha senha” não envia e-mail | Responsável |
| Dados legais (`LEGAL_COMPANY_NAME`, `LEGAL_CNPJ`, `LEGAL_ADDRESS`) | Ausentes em Production; páginas legais exibem marcadores e aviso de rascunho | Responsável + revisão jurídica |
| Cobrança Mercado Pago validada em sandbox/real | Código e testes com mocks aprovados; falta validação ponta a ponta com credenciais de teste e decisão de ligar flags | Responsável |
| Plano da Vercel | Hobby é para uso não comercial; produto pago exige plano compatível | Responsável |
| Backup/monitoramento do Neon e alertas de erro | Verificar retenção de backup e configurar monitoramento | Responsável |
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
- As 16 migrações **já estão aplicadas** no banco de produção (e no sandbox);
  ainda assim, conferir `npx prisma migrate status` antes do deploy.

## 3. Gmail em Production (conta `manageone.servicess@gmail.com`)

A caixa central é o caminho preferido para “Esqueci minha senha” (envio) e para
a Caixa de entrada do admin. Hoje só existe configuração no escopo Preview e
nenhuma caixa conectada em Production. Passos para a responsável:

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

O banco de produção já tem as 16 migrações aplicadas e as credenciais/flag de
webhook existem por nome no escopo Production. Antes de cobrar de verdade:

1. Confirmar `MERCADOPAGO_ENV=production`, `MERCADOPAGO_ACCESS_TOKEN`,
   `MERCADOPAGO_PUBLIC_KEY` e `MERCADOPAGO_WEBHOOK_SECRET` da **aplicação de
   produção** (não misturar com a de teste).
2. No painel do Mercado Pago, webhook `https://<DOMINIO>/api/webhooks/mercadopago`
   com os quatro tópicos: `orders`, `payment`, `subscription_preapproval`,
   `subscription_authorized_payment`.
3. Confirmar `CRON_SECRET` em Production e a chamada diária do `vercel.json`
   (`GET /api/cron/payments`); opcionalmente um agendador externo horário com
   `Authorization: Bearer <CRON_SECRET>`.
4. Decidir `SUBSCRIPTION_GRACE_DAYS` (sugestão 3 dias; padrão 0) e se
   `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL=true` é necessário para receber
   eventos de Assinaturas (validar em teste antes).
5. Ligar as flags **uma por vez**, testando em sandbox primeiro:
   `MERCADOPAGO_PIX_ORDERS_ENABLED`, depois
   `MERCADOPAGO_CARD_RECURRING_ENABLED`. `MERCADOPAGO_CARD_ONEOFF_ENABLED` não
   existe em Production e só deve ser ligada se o cartão avulso for usado.
6. Validar ponta a ponta (em ambiente de teste, nunca cobrando valores reais
   sem autorização): Pix gerado → pagamento → webhook → ativação; cartão
   recorrente → primeira cobrança aprovada → renovação; cancelamento mantendo
   acesso até o fim do período; recusa/expiração não libera acesso; reenvio de
   webhook não estende período duas vezes.
7. A conta Mercado Pago precisa estar aprovada para **Assinaturas**.
8. Rollback: desligar as flags interrompe novas cobranças; assinaturas já
   criadas no provedor precisam ser canceladas em `/assinatura` ou no painel.

## 5. Verificações técnicas já executadas (15/12/2026)

- `vitest run`: 37 arquivos / 452 testes aprovados.
- `tsc --noEmit`, `npm run lint`: sem erros.
- `prisma validate` e `prisma generate`: OK.
- `npm audit --audit-level=high`: 0 vulnerabilidades na sandbox.
- `npm run build`: compilação de produção concluída.
- CI do PR #20: `validate` verde e CodeQL sem alertas abertos (corrigido
  `js/double-escaping` em `src/lib/services/gmail-inbox.ts`).
- Neon (somente leitura): sandbox e Production com as 16 migrações aplicadas;
  índices de `Payment` e tabela `PaymentReconciliationCursor` presentes.
- GitHub: secret scanning e push protection ativos, Dependabot + security
  updates ativos, CodeQL default setup ativo, `main` e `sandbox/mercadopago`
  protegidas com PR + check `validate` + enforce admins.
- Produção intocada: nenhum deploy, migração ou alteração de variável foi feito
  em Production.

## 6. Pendências que não puderam ser executadas nesta etapa

- Teste funcional autenticado no Preview: as deployments estão protegidas por
  Vercel Authentication e a última Preview pronta é de commit anterior
  (`922fba3`); não foi alterada a proteção nem feito novo deploy.
- Benchmark/carga real: apenas revisão e testes com banco simulado.
- Teste real de recebimento de e-mail em Production e cobrança real de Mercado
  Pago: dependem das credenciais e da autorização da responsável.
- Revisão jurídica e preenchimento de dados empresariais/fiscais.
