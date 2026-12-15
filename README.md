# ManageOne

SaaS de gestão para pequenos negócios: agenda com controle de faltas, orçamentos, clientes com retorno, estoque com alerta, ordens de serviço, relatórios, lembretes, notificações e um assistente de IA que lê os dados reais da empresa.

Plano único **ManageOne Completo — R$ 49,90/mês**, com pagamento por **Pix**. Com as credenciais do Mercado Pago configuradas, cada empresa recebe uma cobrança própria, o webhook assinado confirma o recebimento e a assinatura é ativada sem intervenção manual. Sem essas credenciais, o sistema cai no modo manual: QR estático e confirmação por um administrador da plataforma. Não existe simulação de pagamento nem aprovação pelo navegador.

---

## Stack

| Camada | Tecnologia |
| --- | --- |
| Aplicação | Next.js 15 (App Router) + React 19 + TypeScript |
| Estilo | Tailwind CSS 4 + Lucide |
| Validação | Zod |
| Banco | PostgreSQL 16 + Prisma ORM |
| Autenticação | Sessões opacas próprias (cookie httpOnly + hash SHA-256 no banco), scrypt para senhas |
| Testes | Vitest |
| E-mail | Nodemailer (SMTP) + caixa Gmail central via OAuth (administração da plataforma) |
| IA | Endpoint compatível com OpenAI Chat Completions, chave somente no servidor |

Sem Supabase, Firebase ou qualquer banco no navegador. Toda autorização é feita no servidor.

---

## Rodando localmente

Pré-requisitos: **Node.js 20.9+** e npm. Não é necessário instalar PostgreSQL nem Docker: o projeto baixa os binários oficiais do PostgreSQL 16 via `embedded-postgres`.

```bash
npm install
copy .env.example .env      # no PowerShell; no bash use: cp .env.example .env
npm run db:start            # sobe o PostgreSQL local na porta 5433
npm run db:deploy           # aplica as migrações
npm run dev                 # http://localhost:3000
```

Crie uma conta em `/cadastro` e conclua o onboarding. A assinatura começa como **aguardando pagamento**; para testar os módulos localmente, use a empresa de demonstração abaixo ou aprove o pagamento pelo painel global.

### Contas de desenvolvimento (opcionais)

```bash
npm run seed:demo
```

Cria a empresa fictícia **Empresa Demonstração 360** com clientes, agenda, orçamentos, estoque, ordens, lembretes e notificações. Todos os registros são fictícios e marcados como demonstração; a assinatura é um registro de demonstração, sem cobrança.

```bash
# Windows PowerShell
$env:ADMIN_EMAIL="admin@seudominio.com"
$env:ADMIN_NAME="Seu Nome"
$env:ADMIN_PASSWORD="uma-senha-forte-123"
npm run admin:create
```

Também é possível rodar sem variáveis e informar os dados no terminal. O script só promove um usuário existente após confirmar a senha dele. **Nenhum usuário consegue se tornar administrador global pela interface.**

> Os scripts `seed:demo` e `admin:create` são ferramentas locais. `seed:demo` recusa execução com `NODE_ENV=production`.

### Parar o banco

```bash
npm run db:stop
npm run db:status
```

Os dados ficam em `%LOCALAPPDATA%\Gestao360\pg` quando o caminho do projeto contém acentos (caso de `Gestão360`), porque o `initdb` do PostgreSQL no Windows não aceita caminhos não-ASCII. Em caminhos ASCII os dados ficam em `.data/pg`.

---

## Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Servidor de desenvolvimento |
| `npm run build` / `npm start` | Build e execução de produção |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Testes unitários (Vitest) |
| `npm run db:start/db:stop/db:status` | Ciclo de vida do PostgreSQL local |
| `npm run db:migrate` | Cria migração em desenvolvimento |
| `npm run db:deploy` | Aplica migrações pendentes |
| `npm run db:studio` | Prisma Studio |
| `npm run admin:create` | Cria/promove o administrador global |
| `npm run seed:demo` | Empresa fictícia de demonstração |

---

## Estrutura

```
prisma/            schema, migrações e seed do Prisma
scripts/           PostgreSQL local, criação de admin e dados de demonstração
public/            imagens e o QR Code Pix original (public/pix)
src/app/
  (marketing)/     site público: home, preços, FAQ
  (auth)/          login, cadastro, recuperação e redefinição de senha
  (onboarding)/    primeiros passos após o cadastro
  (app)/           área autenticada: painel e módulos
  (admin)/         administração global da plataforma
  (legal)/         termos, privacidade, cancelamento, dados (LGPD)
  suporte/         atendimento (formulário de ticket)
  robots.ts / sitemap.ts   indexação apenas do site público e páginas legais
  not-found.tsx / error.tsx / global-error.tsx   páginas de erro
src/lib/
  auth/            sessão, senhas, tokens, rate limit, auditoria
  services/        regras de negócio (IA, relatórios, insights, notificações)
  validation/      schemas Zod
src/components/    UI kit e componentes de interface por módulo
tests/             testes unitários
docs/              arquitetura, implantação e testes
```

---

## Variáveis de ambiente

Todas estão documentadas em `.env.example`. Resumo:

| Variável | Uso | Obrigatória |
| --- | --- | --- |
| `DATABASE_URL` | Conexão PostgreSQL | Sim |
| `APP_URL` | URL pública (links de e-mail e metadados) | Sim em produção |
| `SMTP_*` | Envio de e-mail de recuperação de senha (fallback) | Não |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`, `GMAIL_TOKEN_ENCRYPTION_KEY` | Caixa Gmail central da plataforma (OAuth: leitura da caixa e envio do link de redefinição) | Não |
| `TRUST_PROXY` | `1` somente atrás de proxy reverso confiável fora da Vercel | Não |
| `MERCADOPAGO_*`, `CRON_SECRET`, `SUBSCRIPTION_GRACE_DAYS` | Cobrança automática (Pix/cartão), webhook e conciliação — ver [docs/PAGAMENTOS.md](docs/PAGAMENTOS.md) | Não |
| `PREVIEW_DATABASE_ISOLATED` | `true` no escopo Preview da Vercel (fail-closed) — ver [docs/PREVIEW.md](docs/PREVIEW.md) | Não |
| `DEV_SHOW_RESET_LINK` | Mostra o link de redefinição na tela em dev | Não |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | Assistente de IA | Não |
| `SUPPORT_EMAIL`, `SUPPORT_WHATSAPP` | Canais exibidos no suporte e aviso de novo chamado | Recomendadas |
| `LEGAL_*` | Dados da empresa nas páginas legais | Sim antes de publicar |
| `ADMIN_*` | Usadas apenas por `npm run admin:create` | Não |

Sem SMTP **e sem caixa Gmail conectada**, a recuperação de senha informa que o envio não está habilitado — não há simulação. A caixa Gmail central é conectada por um administrador da plataforma em `/admin/email` (OAuth com `state` + PKCE; token cifrado com AES-256-GCM usando o e-mail da caixa como AAD) e tem prioridade sobre o SMTP no envio do link de redefinição. Sem chave de IA, a página `/ia` exibe **“IA não ativada”** e o restante do produto continua funcionando.

---

## Segurança e multiempresa

- Senhas com scrypt (`N=32768`), salt por usuário e comparação em tempo constante.
- Sessão opaca de 30 dias; o banco guarda apenas o hash do token. Logout, troca de senha e desativação de membro encerram sessões. No reset de senha, o consumo do link, a troca da senha, a revogação das sessões e o registro de auditoria acontecem na mesma transação.
- Rate limit por IP e por conta em login e recuperação de senha, com registro de auditoria. O IP só vem de `x-real-ip`/`x-forwarded-for` na Vercel ou com `TRUST_PROXY=1` (proxy reverso confiável à frente); fora disso, cai em um bucket compartilhado `local`.
- Toda consulta e mutação filtra por `companyId` da sessão — IDs enviados pelo navegador nunca definem a empresa. Escritas usam `updateMany({ where: { id, companyId } })` ou condição equivalente.
- Perfis: `PROPRIETARIO` (completo), `ADMINISTRADOR` (operação e gestão de funcionários) e `FUNCIONARIO` (apenas módulos liberados individualmente). Só o proprietário cria ou altera administradores; ninguém altera o próprio acesso pela tela de equipe.
- Módulos desligados pela empresa bloqueiam o acesso inclusive do proprietário.
- A assinatura é checada no servidor antes de cada módulo; suspensão e vencimento redirecionam para `/assinatura`.
- O `/api/health` é público e devolve apenas `{"status":"ok"}` ou `{"status":"degraded"}` (503), sem expor variáveis, ambiente ou versão.
- **Limite conhecido (decisão de produto):** o cadastro responde “Este e-mail já possui uma conta” quando o endereço está em uso. Isso permite descobrir se um e-mail está cadastrado; o risco é mitigado pelo rate limit e pela ausência de outros dados. Recuperação de senha e redefinição usam resposta genérica.

---

## Pagamentos e Pix

O plano único custa **R$ 49,90/mês**. Há dois caminhos de cobrança:

- **Mercado Pago (automático):** Pix pela Orders API e cartão recorrente pela API de Assinaturas, com webhook assinado (`x-signature`), consulta autenticada ao provedor e conciliação horária. Fica **desligado por padrão** — as flags `MERCADOPAGO_*_ENABLED` ausentes valem `false` e, sem `MERCADOPAGO_ENV` válido, nenhuma cobrança acontece. Guia operacional completo, incluindo ordem segura de ativação e sandbox, em [docs/PAGAMENTOS.md](docs/PAGAMENTOS.md).
- **Pix manual (contingência):** o código Pix do plano está em `src/lib/config.ts` (`PIX_CODE`) e é copiado exatamente como recebido. A imagem do QR Code deve ser o **arquivo original** do recebedor em `public/pix/pix-manageone.png`. Enquanto a imagem não for adicionada, a página de assinatura mostra apenas o código copia-e-cola e um aviso — nenhum QR alternativo é gerado. Leia `public/pix/LEIA-ME.txt`. A confirmação é manual, feita em `/admin/empresas/[id]` pelo administrador global, e fica registrada na auditoria.

---

## Testes e verificação

```bash
npm test
npm run typecheck
npm run build
```

Os testes cobrem formatação de dinheiro/datas no fuso de São Paulo, regras de perfil e módulos, proteção contra redirecionamento aberto, IP confiável, escape de CSV, intervalos de relatório, schemas de validação, limite mensal da IA, regras de transição de agendamento, paginação e valores monetários, regras puras de pagamento (status, ambiente, webhook, recorrência, conciliação), criptografia do token Gmail e regras de verificação LGPD. Detalhes em [docs/TESTES.md](docs/TESTES.md).

---

## Documentação

- [Arquitetura e modelo de dados](docs/ARQUITETURA.md)
- [Implantação em produção](docs/IMPLANTACAO.md)
- [Testes](docs/TESTES.md)
- [Pagamentos — Mercado Pago](docs/PAGAMENTOS.md)
- [Preview isolada (sandbox)](docs/PREVIEW.md)

## Antes de publicar

1. Preencher `LEGAL_*` com os dados reais da empresa (as páginas legais exibem avisos enquanto estiverem vazios).
2. Configurar `SMTP_*` e/ou conectar a caixa Gmail central em `/admin/email`; configurar `SUPPORT_EMAIL`.
3. Adicionar a imagem original do QR Code Pix.
4. Configurar a IA (opcional) e revisar o limite mensal por empresa.
5. Usar um PostgreSQL gerenciado, conferir `npx prisma migrate status` (sem migrações pendentes antes do deploy que usa os campos novos), rodar `npx prisma migrate deploy` e criar o administrador global.
6. Revisar os textos legais com apoio jurídico — o conteúdo atual é um modelo, não uma consultoria.
