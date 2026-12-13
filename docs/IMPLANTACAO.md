# Implantação

Este guia assume uma VPS Linux ou um serviço que rode Node.js 20.9+ e permita apontar um domínio com HTTPS. O banco deve ser um PostgreSQL gerenciado (ou uma instância com backup). Não use o PostgreSQL local de `scripts/db.ts` em produção.

## 1. Banco de dados

1. Crie a base PostgreSQL e um usuário dedicado com permissão somente na base do projeto.
2. Monte a `DATABASE_URL` com SSL quando o provedor exigir:

```env
DATABASE_URL="postgresql://usuario:senha@host:5432/manageone?schema=public&sslmode=require"
```

3. Aplique as migrações **sem** `migrate dev` (que cria migrações e pode resetar dados):

```bash
npm ci
npx prisma migrate deploy
npx prisma generate
```

## 2. Variáveis de ambiente

Copie `.env.example` e preencha:

| Variável | Observação |
| --- | --- |
| `DATABASE_URL` | obrigatória, com SSL se aplicável |
| `APP_URL` | URL pública com HTTPS, sem barra final |
| `NODE_ENV` | `production` |
| `SMTP_HOST/PORT/USER/PASS/FROM` | necessários para recuperação de senha por e-mail |
| `DEV_SHOW_RESET_LINK` | mantenha `false` em produção |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | opcionais; sem eles a IA fica “não ativada” |
| `SUPPORT_EMAIL`, `SUPPORT_WHATSAPP` | exibidos em `/suporte` |
| `LEGAL_COMPANY_NAME`, `LEGAL_CNPJ`, `LEGAL_ADDRESS`, `LEGAL_DPO_EMAIL` | obrigatórios antes de publicar as páginas legais |
| `MERCADOPAGO_ENV` | **`test` ou `production`, exatamente**; ausente/inválido = cobrança automática desligada (fail-closed). Nunca inferido do prefixo da credencial |
| `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` | **secretos, só no servidor**; sem eles nada é cobrado |
| `MERCADOPAGO_PUBLIC_KEY` | pública; usada pelo MercadoPago.js no navegador para tokenizar o cartão |
| `MERCADOPAGO_API_BASE`, `MERCADOPAGO_TIMEOUT_MS` | opcionais; padrão `https://api.mercadopago.com` e `12000` |
| `MERCADOPAGO_PIX_ORDERS_ENABLED`, `MERCADOPAGO_CARD_ONEOFF_ENABLED`, `MERCADOPAGO_CARD_RECURRING_ENABLED` | flags por recurso; ausentes = `false`. Só valem com ambiente apto. Ligue uma por vez, testando no sandbox |
| `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL` | `true` envia `notification_url` na preapproval; padrão desligado (ver `docs/PAGAMENTOS.md`) |
| `CRON_SECRET` | segredo da conciliação `/api/cron/payments`; sem ele a rota responde 503 |
| `SUBSCRIPTION_GRACE_DAYS` | carência de acesso após o vencimento (0–30). `0` mantém o bloqueio no vencimento |

O arquivo `.env` não deve ser versionado nem acessível publicamente. A chave da IA é lida apenas no servidor.

## 3. Build e processo

```bash
npm run build
npm start            # escuta em 127.0.0.1:3000 por padrão
```

Coloque um proxy reverso (Nginx, Caddy ou similar) com HTTPS na frente. Como o cookie de sessão usa `secure` quando `NODE_ENV=production`, acessar por HTTP impediria o login — o HTTPS é obrigatório.

Exemplo de unidade systemd (ajuste caminhos e usuário):

```ini
[Unit]
Description=ManageOne
After=network.target

[Service]
WorkingDirectory=/var/www/manageone
EnvironmentFile=/var/www/manageone/.env
ExecStart=/usr/bin/npm start
Restart=always
User=manageone

[Install]
WantedBy=multi-user.target
```

## 4. Administrador global

Somente no servidor, com acesso ao shell:

```bash
ADMIN_NAME="Seu Nome" ADMIN_EMAIL="admin@seudominio.com" ADMIN_PASSWORD="senha-forte-123" npm run admin:create
```

Se o usuário já existir, o script pede a senha atual dele antes de promover. A interface nunca concede esse papel.

## 5. Pix

**Automático (recomendado)** — Mercado Pago:

1. Crie uma aplicação em `https://www.mercadopago.com.br/developers` (Produção) e copie o **Access Token**.
2. Em "Webhooks", cadastre a URL `<APP_URL>/api/pix/webhook` com o evento **Pagamentos** e copie a **chave secreta**.
3. Configure na Vercel (nunca no chat, nunca no Git):

   ```powershell
   npx vercel env add MERCADOPAGO_ACCESS_TOKEN production
   npx vercel env add MERCADOPAGO_WEBHOOK_SECRET production
   ```

4. Publique. `GET /api/health` passa a mostrar `PIX_AUTOMATICO: true`; `GET /api/pix/webhook` responde `enabled: true`.
5. Teste em `/assinatura`: gere a cobrança, pague um valor real pequeno ou use o ambiente de teste do provedor e confira a ativação automática.

O webhook só libera acesso quando a assinatura `x-signature` confere, o pagamento está `approved`, a cobrança existe e o valor é exatamente o da assinatura. Replay não soma período.

**Manual (fallback)** — sem as variáveis acima:

1. A imagem do QR Code do recebedor está em `public/pix/pix-manageone.png` (512 × 512, PNG, com margem branca). O conteúdo do QR foi conferido com leitor de código de barras: decodifica exatamente o `PIX_CODE` de R$ 49,90.
2. O código em `src/lib/config.ts` (`PIX_CODE`) deve ser copiado exatamente e usado somente para R$ 49,90. O valor vai no campo 54 do próprio código — se o preço mudar, gere um novo código com o emissor do recebedor; nunca edite os dígitos à mão (o CRC final quebraria).
3. A confirmação de cada pagamento é manual em `/admin/empresas/[id]`; confira o extrato antes de confirmar.

No modo manual, o QR estático aparece tanto para assinatura pendente quanto para renovação. Se o arquivo for removido, a tela volta a mostrar apenas o código copia-e-cola com um aviso — nenhum QR alternativo é gerado. Veja `public/pix/LEIA-ME.txt`.

## 5.1. Mercado Pago — Pix (Orders API) e cartão recorrente

A integração está **completa e desligada**. Enquanto as flags estiverem `false` e a migração não for aplicada, o Pix manual continua sendo o único caminho ativo e nenhuma cobrança real é criada. O guia detalhado (fluxos, webhooks, conciliação, CSP, sandbox) está em [`docs/PAGAMENTOS.md`](PAGAMENTOS.md).

### Ordem segura de ativação

1. **Migração primeiro**: `npx prisma migrate deploy`. O Prisma Client já conhece os campos novos; publicar o código antes da migração quebra as telas.
2. **Credenciais** (nunca no chat, nunca no Git), pela CLI da Vercel:

   ```powershell
   npx vercel env add MERCADOPAGO_ACCESS_TOKEN production
   npx vercel env add MERCADOPAGO_WEBHOOK_SECRET production
   npx vercel env add MERCADOPAGO_PUBLIC_KEY production
   npx vercel env add MERCADOPAGO_ENV production      # valor: production
   npx vercel env add CRON_SECRET production          # string longa e aleatória
   npx vercel env add SUBSCRIPTION_GRACE_DAYS production  # 0 a 30; sugere-se 3
   ```

3. **Webhook** no painel do Mercado Pago: `<APP_URL>/api/webhooks/mercadopago`, tópicos **Order/orders**, **payment/Pagamentos**, **subscription_preapproval** e **subscription_authorized_payment**. Copie a chave secreta do webhook para `MERCADOPAGO_WEBHOOK_SECRET` (sem ela a rota responde 503). Detalhe em `docs/PAGAMENTOS.md` §4.
4. **CSP**: já implementada em `next.config.ts` (escopo `https://*.mercadopago.com` em `script-src`, `frame-src`, `connect-src`, `img-src`). Nenhuma ação manual; a seção §6.1 de `docs/PAGAMENTOS.md` explica como validar o CardForm.
5. **Flags, uma de cada vez**, testando em sandbox: `MERCADOPAGO_PIX_ORDERS_ENABLED`, depois `MERCADOPAGO_CARD_RECURRING_ENABLED` (e `MERCADOPAGO_CARD_ONEOFF_ENABLED` só se o cartão avulso for usado). Reverta a flag se o teste falhar; o Pix manual permanece como contingência.
6. **Conciliação**: o Hobby da Vercel não permite cron horário — use agendador externo chamando `GET <APP_URL>/api/cron/payments` a cada hora com `Authorization: Bearer <CRON_SECRET>`. Sem o segredo a rota responde 503; a rotina é idempotente e não cobra duas vezes.

### Como saber que está no ar

- `GET /api/health` mostra `MERCADOPAGO_ENV`, `SANDBOX`, `MERCADOPAGO_READY`, `CARTAO_READY`, `MERCADOPAGO_ISSUE`, `PIX_ORDERS`, `CARTAO`, `CRON` e `GRACE_DAYS`.
- `GET /api/webhooks/mercadopago` responde `enabled: true`, `environment`, `sandbox` e os tópicos ligados.
- `POST` sem `x-signature` válida deve responder 401 — teste com `curl` antes de liberar para clientes.

### Verificação local

```bash
npm test          # regras puras, cliente HTTP com fetch simulado, HMAC e recorrência com banco/provedor simulados
npm run typecheck
npm run build
```

Nenhum teste toca o banco de produção, o Mercado Pago real ou credenciais reais.

### Limites conhecidos

- Assinaturas no Mercado Pago não têm débito automático: só crédito. Débito existe apenas em pagamento avulso.
- A conta precisa estar aprovada para **Assinaturas**; sem isso o `POST /preapproval` é recusado.
- Vercel Hobby é para uso não comercial; um produto pago exige plano compatível.
- Nenhum estorno/cancelamento financeiro é feito pela interface: reembolso continua no painel do Mercado Pago.


## 6. E-mail

Configure SMTP para que “esqueci minha senha” funcione. Sem SMTP, a tela informa que o envio não está habilitado (não há simulação). Recomenda-se um provedor transacional com SPF/DKIM configurados no domínio.

## 6.1. SEO e indexação

`APP_URL` define as URLs de `robots.txt` e `sitemap.xml` — ajuste antes do build. Apenas home e páginas legais são indexáveis; área autenticada, onboarding, admin e telas de senha enviam `noindex` e aparecem como `Disallow` no `robots.txt`. Nenhuma página privada expõe dados de empresa para buscadores.

## 7. Backup e operação

- Backup diário do PostgreSQL com retenção e teste de restauração.
- Monitorar erros do processo (`journalctl` ou equivalente) e o espaço em disco.
- Atualizações: `npm ci`, `npx prisma migrate deploy`, `npm run build`, reiniciar o serviço.
- Não rode `npm run seed:demo` em produção: o script recusa `NODE_ENV=production`, mas mantenha a disciplina de acesso ao servidor.
- Revise periodicamente `AuditLog` para ações de pagamento, equipe e administração.

## 8. Checklist antes de abrir ao público

- [ ] Domínio com HTTPS e `APP_URL` correta
- [ ] `prisma migrate deploy` aplicado
- [ ] Administrador global criado e senha guardada em cofre
- [ ] SMTP testado (recuperação e redefinição)
- [ ] QR Code Pix original publicado e código conferido
- [ ] `LEGAL_*` preenchido e textos revisados juridicamente
- [ ] `SUPPORT_EMAIL`/`SUPPORT_WHATSAPP` reais
- [ ] IA configurada ou decisão explícita de mantê-la desativada
- [ ] `APP_URL` conferida em `robots.txt` e `sitemap.xml`
- [ ] Backup automático e monitoramento ativos
- [ ] Migração `20261213190000_mercadopago_fundacao` aplicada **antes** do deploy que usa os campos novos
- [ ] Webhook `<APP_URL>/api/webhooks/mercadopago` cadastrado com os quatro tópicos e a chave secreta copiada
- [ ] `CRON_SECRET` definido e agendador externo horário chamando `GET /api/cron/payments`
- [x] CSP liberando o escopo `*.mercadopago.com` (implementada em `next.config.ts`; validar o CardForm no sandbox)
- [ ] Flags do Mercado Pago ligadas uma a uma e testadas em sandbox
- [ ] Teste manual: cadastro → onboarding → assinatura → confirmação manual → módulos → logout
- [ ] Teste manual no sandbox: Pix via Orders (webhook + “verificar agora”) e cartão recorrente (criação, cobrança, cancelamento)
