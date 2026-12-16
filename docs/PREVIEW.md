# Preview isolada para testes do Mercado Pago

Objetivo: validar a integração Mercado Pago (Pix via Orders, cartão recorrente,
CSP do CardForm, webhooks e conciliação) em uma **Preview Deployment** da
Vercel, sem que ela leia, grave ou cobre nada da produção.

Regra de ouro: **a Preview não usa o banco de produção nem credenciais de
produção.** Isso é garantido em duas camadas:

1. **Configuração** (Vercel): `DATABASE_URL` e credenciais escopadas por
   ambiente, com valores de teste no escopo Preview.
2. **Código** (fail-closed): em `VERCEL_ENV=preview`, o Prisma Client recusa
   qualquer consulta até existir `PREVIEW_DATABASE_ISOLATED=true`
   (`src/lib/env/preview-safety.ts`), e a cobrança automática fica desligada se
   `MERCADOPAGO_ENV=production` (`src/lib/payments/environment.ts`).

Assim, mesmo que alguém esqueça de separar uma variável, a Preview para — em vez
de gravar/cobrar em produção.

---

## 1. Criar o banco de teste isolado

Recomendação: **projeto Neon novo e vazio**, exclusivo do sandbox.

- Não use o banco de produção.
- Evite "branch" criada a partir da produção: ela é um clone copy-on-write, não
  altera a produção, mas **contém os dados reais** de clientes — desnecessário
  para testar pagamento.
- Região: a mesma da produção (`gru1`/São Paulo) para manter latência próxima.

Passo a passo (Neon):

1. Painel do Neon → **New Project** → nome `manageone-sandbox`, região
   `aws-sa-east-1` (São Paulo).
2. Copie a **connection string** do banco `neondb` (o formato
   `postgresql://usuario:senha@ep-xxxx.sa-east-1.aws.neon.tech/neondb?sslmode=require`).
3. Aplique o schema **somente nesse banco**, a partir da sua máquina:

   ```powershell
   $env:DATABASE_URL="postgresql://...@ep-sandbox.../manageone?sslmode=require"
   npx prisma migrate deploy
   npm run seed:demo        # opcional: dados de demonstração
   ```

   Prefira o script, que recebe a conexão sem eco, recusa alvo local/produção e
   imprime a saída com host mascarado:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1 -DryRun   # só mostra o alvo
   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1           # pede a conexão oculta e migra
   ```

   Ele remove `DATABASE_URL` ao final e **não** define
   `PREVIEW_DATABASE_ISOLATED` (isso é um passo separado, depois da conferência).

   Confirme que a URL é a do banco de teste (`ep-sandbox...`) antes de executar.
   `migrate deploy` aplica todas as migrações pendentes **apenas nesse banco**
   (rode `npx prisma migrate status` antes para conferir o que será aplicado).
4. Guarde a URL no cofre da Vercel (escopo **Preview**), nunca no Git.

Alternativas equivalentes: um projeto Supabase/ Railway/ RDS exclusivo de teste,
ou um Postgres local exposto por túnel (menos indicado para webhook).

## 2. Escopar as variáveis na Vercel

Painel → projeto `manageone` → **Settings → Environment Variables**. O ponto
crítico: variáveis com escopo **All Environments** são entregues também às
Previews.

| Variável | Production | Preview | Development |
| --- | --- | --- | --- |
| `DATABASE_URL` | banco de produção (existente) | **URL do banco de teste** | local |
| `PREVIEW_DATABASE_ISOLATED` | — (não definir) | **`true`** | — |
| `MERCADOPAGO_ENV` | `production` | **`test`** | `test` |
| `MERCADOPAGO_ACCESS_TOKEN` | produção | **credencial de teste** | teste |
| `MERCADOPAGO_PUBLIC_KEY` | produção | **Public Key de teste** | teste |
| `MERCADOPAGO_WEBHOOK_SECRET` | produção | **secret do webhook de teste** | teste |
| `MERCADOPAGO_*_ENABLED` | conforme o recurso liberado | só o que for testar | `false` |
| `CRON_SECRET` | produção | opcional (não agende) | opcional |
| `APP_URL` | domínio real | URL fixa da branch | `http://localhost:3000` |

Ações no painel:

1. Em cada variável de produção, troque o escopo para **Production apenas**
   (isso **não** altera o valor de produção; só impede a herança pela Preview).
2. Crie as versões de teste com escopo **Preview**, incluindo
   `PREVIEW_DATABASE_ISOLATED=true`.
3. **Redeploy** da Preview depois de salvar (variáveis novas só valem no
   próximo build).

> Não copie o Access Token de produção para a Preview. Se ele estiver em
> "All Environments", a Preview herdaria credencial real — e o guard de código
> só bloqueia quando `MERCADOPAGO_ENV=production`; a separação de credencial é
> responsabilidade da configuração.

## 3. Webhook da Preview

A URL de notificação muda a cada deployment. Prefira a **URL fixa da branch**
(alias `*-git-sandbox-mercadopago-*.vercel.app`) e cadastre no painel do Mercado
Pago, na aplicação **de teste**, a URL:

```
https://<alias-da-branch>/api/webhooks/mercadopago
```

Tópicos: `orders`, `payment`, `subscription_preapproval`,
`subscription_authorized_payment` (detalhe em `docs/PAGAMENTOS.md` §4). Copie a
chave secreta para `MERCADOPAGO_WEBHOOK_SECRET` no escopo Preview.

A Preview não deve receber o agendador horário; a conciliação roda só no
domínio de produção.

## 4. Verificar que está isolada

Com a Preview no ar:

```powershell
curl https://<alias-da-branch>/api/health
```

O `/api/health` é público e, de propósito, **mínimo** (não expõe ambiente,
flags nem credenciais):

- `200` com `{"status":"ok"}` → o banco de teste respondeu ao `SELECT 1`;
- `503` com `{"status":"degraded"}` → banco inacessível **ou** Preview bloqueada
  pelo guard (falta `PREVIEW_DATABASE_ISOLATED=true`, falta `DATABASE_URL` ou
  faltou redeploy após salvar as variáveis).

Para confirmar a separação em si, olhe a configuração (não o endpoint):

- `npx vercel env ls` → `DATABASE_URL` de teste, `PREVIEW_DATABASE_ISOLATED=true`
  e `MERCADOPAGO_ENV=test` no escopo **Preview**; nenhuma credencial de produção
  herdada por "All Environments";
- a tela `/assinatura` na Preview mostra o aviso “Ambiente de teste (sandbox)”
  quando o checkout está ligado;
- `GET /api/webhooks/mercadopago` → `{"ok":true}`; `POST` sem segredo → `503`.

Se a Preview estiver **bloqueada de propósito** pelo guard, toda consulta ao
banco lança erro até existir `PREVIEW_DATABASE_ISOLATED=true` no escopo Preview
e um novo deployment.

### Acesso à Preview e proteção

Com a Deployment Protection da Vercel ligada (SSO), só o dono/time autenticado
abre a URL da Preview. O comando `vercel curl` pode criar automaticamente um
**Protection Bypass for Automation** no projeto para chamadas de linha de
comando; esse segredo persiste até ser revogado em **Settings → Deployment
Protection**. Revogue-o quando terminar os testes e nunca o copie para issues,
relatórios ou Git.

Para testar uma variável diferente sem alterar o escopo Preview do projeto
(ex.: `SUBSCRIPTION_GRACE_DAYS`), use `vercel deploy --env NOME=valor`: a
variável vale somente naquele deployment e o escopo do projeto fica intacto.

## 5. O que acontece se algo estiver errado

| Situação | Comportamento |
| --- | --- |
| Preview sem `PREVIEW_DATABASE_ISOLATED=true` | Toda consulta ao banco lança erro explícito; `/api/health` responde `503 {"status":"degraded"}` (sem detalhar o motivo, pois o endpoint é público). Nenhum dado é lido/gravado |
| Preview sem `DATABASE_URL` | `PREVIEW_BANCO: missing_database_url`; mesma recusa |
| Preview com `MERCADOPAGO_ENV=production` | Cobrança automática desligada (`preview_requires_test`); a tela informa indisponibilidade (sem fallback manual) |
| Produção | Sem mudança: o guard só age quando `VERCEL_ENV=preview` |

Resultado da validação funcional realizada em 15/12/2026 (Preview do commit
`10ab7c7`, perfis, isolamento, pagamentos/assinaturas e limpeza):
[`docs/VALIDACAO-FUNCIONAL-PREVIEW.md`](VALIDACAO-FUNCIONAL-PREVIEW.md).

O deployment validado em 15/12/2026 é `dpl_98NLoBBXoDX6LnK4V3NfN4deieiT`
(<https://manageone-jwvfl3yug-menu-flow1.vercel.app>).

Em 16/12/2026 o branch da PR #24 (`fix/login-grace-access-rule`) foi validado
em Previews próprias com `SUBSCRIPTION_GRACE_DAYS=5` aplicada **somente ao
deployment** (`vercel deploy --env SUBSCRIPTION_GRACE_DAYS=5`; o projeto não
tem Git conectado, então não se usa `vercel env add --git-branch`):

| Deployment | Commit | Resultado |
| --- | --- | --- |
| `dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` (<https://manageone-1ydbs1kor-menu-flow1.vercel.app>) | `66c4fa3` | 47/48 — revelou divergência de `VENCIDA` na tela `/assinatura` |
| `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` (<https://manageone-hysl73ln2-menu-flow1.vercel.app>) | `74ffb30` | **49/49** asserções, 0 falhas |

O SSO permaneceu ativo nos dois deployments; o Protection Bypass for
Automation temporário foi revogado ao final (0 bypasses) e as fixtures
`pr24.*` foram removidas do Neon sandbox (os 7 usuários `pv20261215.*` foram
preservados). O registro completo está no `docs/VALIDACAO-FUNCIONAL-PREVIEW.md`
do branch da PR #24. Depois do merge da PR #24 será necessário novo deployment
e nova validação no ambiente de destino.

## 6. Depois dos testes

- Remover/limpar o banco de teste e as variáveis de Preview, se não forem mais
  usadas.
- Revogar o **Protection Bypass for Automation** em Settings → Deployment
  Protection, caso o `vercel curl` tenha criado um.
- A branch `sandbox/mercadopago` pode ser apagada; a `main` não é afetada.
- Nenhuma migração é aplicada em produção por este fluxo.
