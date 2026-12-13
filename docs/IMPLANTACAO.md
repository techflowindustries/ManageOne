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
- [ ] Teste manual: cadastro → onboarding → assinatura → confirmação manual → módulos → logout
