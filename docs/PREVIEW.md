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
   `migrate deploy` aplica todas as migrações pendentes — inclusive
   `20261213190000_mercadopago_fundacao` — **apenas nesse banco**.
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

Confira:

- `environment`: `preview`
- `env.PREVIEW`: `true` e `env.PREVIEW_BANCO`: `isolated`
- `env.MERCADOPAGO_ENV`: `test` e `env.SANDBOX`: `true`
- `database.reachable`: `true`
- `env.MERCADOPAGO_ISSUE`: `null`

Se `PREVIEW_BANCO` vier `not_confirmed`, a Preview está **bloqueada de
propósito**: falta `PREVIEW_DATABASE_ISOLATED=true` ou o redeploy.

## 5. O que acontece se algo estiver errado

| Situação | Comportamento |
| --- | --- |
| Preview sem `PREVIEW_DATABASE_ISOLATED=true` | Toda consulta ao banco lança erro explícito; `/api/health` responde `503` com o motivo. Nenhum dado é lido/gravado |
| Preview sem `DATABASE_URL` | `PREVIEW_BANCO: missing_database_url`; mesma recusa |
| Preview com `MERCADOPAGO_ENV=production` | Cobrança automática desligada (`preview_requires_test`); Pix manual permanece |
| Produção | Sem mudança: o guard só age quando `VERCEL_ENV=preview` |

## 6. Depois dos testes

- Remover/limpar o banco de teste e as variáveis de Preview, se não forem mais
  usadas.
- A branch `sandbox/mercadopago` pode ser apagada; a `main` não é afetada.
- Nenhuma migração é aplicada em produção por este fluxo.
