# Validação funcional em Preview (15/12/2026)

Validação ponta a ponta do ManageOne em um **Preview Deployment** da Vercel,
com banco de teste isolado, SSO preservado e contas fictícias por perfil.
Nenhuma alteração foi feita em produção, em dados de clientes ou em cobranças.

## Identificação do ambiente

| Item | Valor |
| --- | --- |
| Commit validado | `10ab7c7` (branch `sandbox/mercadopago`) |
| Deployment | Preview `dpl_98NLoBBXoDX6LnK4V3NfN4deieiT` (`READY`) |
| Endereço do Preview | <https://manageone-jwvfl3yug-menu-flow1.vercel.app> |
| Produção | intocada (`dpl_4bCeYsaRAUNjBmzQvbuTw9MkhmRd` / `main` sem merge) |
| Banco | Neon sandbox (`manageone-sandbox`, branch `production`) |
| Mercado Pago | credenciais de teste (`MERCADOPAGO_ENV=test`); nenhuma cobrança real |

Flags confirmadas no escopo **Preview** da Vercel (sem exibir valores de
segredos): `PREVIEW_DATABASE_ISOLATED=true`,
`PREVIEW_ACCESS_OVERRIDE=false`,
`PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED=true`, `MERCADOPAGO_ENV=test`,
`MERCADOPAGO_PIX_ORDERS_ENABLED=true`,
`MERCADOPAGO_CARD_RECURRING_ENABLED=true`,
`MERCADOPAGO_CARD_ONEOFF_ENABLED=false`.

O `DATABASE_URL` do escopo Preview aponta para o Neon sandbox; `main` e o
deployment de produção não foram alterados.

### Acesso autenticado sem desligar o SSO

A Deployment Protection da Vercel continuou ativa para todo o projeto
(`ssoProtection.deploymentType = "all_except_custom_domains"`). O acesso
programático aos testes usou um **Protection Bypass for Automation
temporário**, com o segredo mantido apenas em arquivo temporário fora do
repositório (nunca impresso, nunca versionado) e **revogado ao final**.

- Sem bypass: `GET /api/health` responde `302` (redireciona para o SSO).
- Com bypass: `GET /api/health` responde `200 {"status":"ok"}`.

As sessões dos perfis foram criadas no banco sandbox e usadas por um proxy
local temporário (em `127.0.0.1`, encerrado ao final) apenas para os testes de
navegador; o proxy repassava a origem do Preview para que as Server Actions
fossem aceitas pela verificação de mesma origem do Next.js. O app não foi
alterado para isso.

## Contas e dados fictícios (fixture isolada)

Tudo com o prefixo `pv20261215`, e-mails no domínio reservado
`@manageone.test` e IDs/segredos/credenciais somente em arquivo temporário
apagado ao final. Senhas não são registradas neste documento.

| Perfil | Estado no sandbox |
| --- | --- |
| Não autenticado | sem cookie de sessão |
| Administrador da plataforma | `isPlatformAdmin`, sem vínculo com empresa |
| Empresa com assinatura ativa | `PROPRIETARIO`, assinatura `ATIVA` (Pix manual) |
| Funcionário restrito | `FUNCIONARIO`, módulos `AGENDA`, `CLIENTES`, `RELATORIOS` |
| Empresa sem assinatura | assinatura `AGUARDANDO_PAGAMENTO`, sem pagamento |
| Empresa com pagamento pendente | `AGUARDANDO_PAGAMENTO`, 1 `Payment` `PENDENTE`/`PIX`/`action_required` com `providerOrderId` e `pixCode` fictícios (`PV-…-20261215`), sem cobrança real |
| Usuário de outra empresa | `PROPRIETARIO`, assinatura `ATIVA`, dados próprios (`PV Outra …`) |
| Empresa do simulador | `AGUARDANDO_PAGAMENTO`/`PIX_MANUAL`, sem vínculo de recorrência, usada no simulador de Preview |

A empresa ativa e a empresa “outra” têm dados próprios em todos os módulos
(clientes, serviços, agendamentos, orçamentos com itens, ordens de serviço com
itens, produtos, categorias, movimentação de estoque, lembretes, notificações,
equipe) para permitir checagem de isolamento por ID e por listagem/CSV.

## Como foi validado

1. **Harness HTTP** com login real (POST do Server Action de login com o
   formulário multipart da página `/login`, senha lida apenas do arquivo
   temporário) e matriz de rotas/APIs por perfil. Redirects de Server
   Components em streaming (`200` + `<meta http-equiv="refresh">`) e “não
   encontrado” em streaming (`200` + `NEXT_HTTP_ERROR_FALLBACK;404`) foram
   tratados como redirect/404, sempre conferindo ausência de dados alheios no
   HTML.
2. **Teste de UI em navegador real** (Chrome headless via CDP, perfil
   temporário) com capturas de tela: navegação de todos os módulos, abas
   Pix/Cartão, bloqueios, isolamento, admin e o fluxo completo do simulador.
3. **Conferência no banco sandbox** do estado do simulador e do pagamento
   pendente após os testes.
4. **Checks estáticos** no commit `10ab7c7`.

## Resultados

### Harness HTTP — 152/152 asserções

| Grupo | Resultado |
| --- | --- |
| Anônimo e proteção (SSO/bypass, páginas públicas, health, webhook, cron, redirects para login) | 23/23 |
| Login real das 7 contas (redirect esperado por perfil) | 14/14 |
| Administrador da plataforma (`/admin`, suporte, solicitações, e-mail, empresas; bloqueio de não-admin e desvio de admin para `/admin`) | 11/11 |
| Empresa ativa (todos os módulos, listagens, detalhes, edição, novos, lembretes, notificações, equipe, configurações, assinatura) | 29/29 |
| Exportação CSV (`clientes`, `agendamentos`, `orcamentos`, `ordens`, `estoque`; tipo inválido → 400) | 8/8 |
| Isolamento por ID (empresa ativa com IDs da outra empresa → não encontrado, sem vazamento) | 7/7 |
| Funcionário restrito (permitidos, bloqueios com mensagem, configurações somente leitura, `/assinatura` → `/painel`, `/admin` → `/painel`, CSV `clientes` → 403 “restrita a proprietários e administradores”) | 19/19 |
| Empresa sem assinatura (painel, módulos, lembretes, notificações, configurações, equipe e exportação → `/assinatura`; `/assinatura` acessível) | 10/10 |
| Pagamento pendente (`/painel` e `/clientes` → `/assinatura`; `/assinatura` mostra “Aguardando pagamento” sem link `mercadopago.com`; `/admin` → `/painel`) | 6/6 |
| Outra empresa (dados próprios, sem dados da ativa em páginas e CSVs; IDs da ativa → não encontrado; `/admin*` → `/painel`) | 22/22 |
| Simulador de Preview (página e abas renderizam; `/painel` bloqueado antes de ativar) | 3/3 |

Comportamentos de API observados:

- `GET /api/health` → `200 {"status":"ok"}` com `cache-control: no-store`.
- `GET /api/webhooks/mercadopago` → `200 {"ok":true}`.
- `POST /api/webhooks/mercadopago` com tópico desconhecido/`{}` → `200`
  ignorado (`"ignored":"topico"`); tópico `order` sem segredo ou com
  `x-signature` inválida → `401 assinatura_invalida`; `type=order` sem
  `data.id` → `400 sem_data_id`.
- `GET /api/cron/payments` sem segredo → `401`/`503` com `"ok":false`.

### Teste de UI em navegador — 43/43 asserções

- **Anônimo**: `/login` renderiza; `/painel` redireciona para `/login`.
- **Empresa ativa**: `/painel` com dados próprios; menu; `/clientes` com
  Alfa/Beta e sem Gama; todos os módulos carregam (`agenda`, `orcamentos`,
  `ordens`, `estoque`, `relatorios`, `ia`, `equipe`, `configuracoes`);
  `/assinatura` com abas Pix/Cartão; aba Cartão mostra o simulador de Preview
  com selo `TESTE LOCAL`.
- **Funcionário restrito**: `/painel`, `/clientes`, bloqueio de `/estoque` e
  `/equipe` com mensagens, `/assinatura` → `/painel`, `/configuracoes`
  somente leitura.
- **Sem assinatura**: `/assinatura` acessível; `/painel` e `/clientes` →
  `/assinatura`.
- **Pagamento pendente**: `/assinatura` mostra o aviso de modo teste
  “Simulação de Pix — não escaneie este QR Code” e “Verificar aprovação do
  teste”, sem link para cobrança real; `/painel` → `/assinatura`.
- **Outra empresa**: dados próprios, sem dados da ativa; abrir cliente da
  ativa exibe a página “ERRO 404 — Esta página não existe” (sem dados);
  `/admin` → `/painel`.
- **Administrador**: `/admin` lista empresas; `/admin/suporte` mostra o
  chamado fictício.
- **Simulador de Preview** (fluxo completo):
  1. estado inicial “Simulação ainda não iniciada”;
  2. “Simular assinatura aprovada” → mensagem de ativação e `/painel` liberado;
  3. “Simular renovação recusada” → assinatura `VENCIDA`, aviso de acesso
     suspenso e `/painel` bloqueado redirecionando para `/assinatura`;
  4. “Simular renovação aprovada” → assinatura `ATIVA`, mensagem de renovação
     aprovada e `/painel` liberado novamente.
- Erros de console/rede do app: **0**. O único ruído de console (42
  ocorrências) é o script `vercel.live/_next-live/feedback/feedback.js`
  injetado pela plataforma de Preview e bloqueado pela CSP do produto — não é
  erro do ManageOne e não justifica afrouxar a CSP.

### Estado no banco sandbox após o fluxo do simulador

- Assinatura da empresa do simulador: `ATIVA`, `CARD_RECURRING`,
  `providerPreapprovalId` iniciando em `preview_sim_`, `providerStatus`
  `authorized`, período vigente e `suspendedAt` nulo.
- Pagamentos simulados (`provider = preview_simulation`): primeira mensalidade
  `CONFIRMADO`, renovação recusada `RECUSADO`, renovação aprovada
  `CONFIRMADO`.
- Auditoria: `subscription.preview_simulation_started`,
  `subscription.preview_simulation_renewal_failed` e
  `subscription.preview_simulation_renewal_approved`.
- Empresa com pagamento pendente permaneceu em `AGUARDANDO_PAGAMENTO` com o
  único pagamento `PENDENTE` fictício — nada foi confirmado nem cobrado.
- Durante a validação, uma primeira execução do clique no simulador falhou com
  `500` por causa do `Origin` de loopback do proxy local; corrigido o proxy, a
  ação respondeu `200` e gravou normalmente. Não era defeito da aplicação.

### Checks no repositório (`10ab7c7`)

| Check | Resultado |
| --- | --- |
| `npm test` (Vitest) | 37 arquivos, 452 testes aprovados |
| `npm run typecheck` (`tsc --noEmit`) | sem erros |
| `npm run lint` (ESLint) | sem erros |
| `npm run build` | concluído com sucesso |

## Achados e observações

- **Nenhum defeito de aplicação encontrado no commit `10ab7c7`** nos fluxos
  exercitados. As falhas iniciais do harness eram premissas de teste
  incorretas (streaming de redirect/404 do Next.js 16, ramo de teste do Pix
  que mostra aviso em vez de QR Code e simulador montado apenas na aba
  “Cartão de crédito”).
- **Selos na assinatura simulada recusada**: com renovação recusada,
  `providerStatus` vira `rejected`, `isRecurringActive` passa a ser falso e o
  selo do plano mostra “Pix” ao lado de “Vencida” (o modo efetivo volta a
  permitir Pix). É coerente com a regra de negócio, mas pode confundir
  visualmente; ajuste cosmético opcional para o futuro.
- **Script do Vercel Live**: a Vercel injeta `feedback.js` em deployments de
  Preview; a CSP do app o bloqueia. Artefato da plataforma, não do produto.

## O que não foi exercitado nesta rodada

- Pagamento real ou cobrança no Mercado Pago (proibido por escopo); apenas
  credenciais/ambiente de teste e o simulador local.
- Webhook com assinatura HMAC válida de ponta a ponta, criação de preapproval
  e conciliação contra o provedor externo (cobertos por testes unitários com
  provedor simulado, não contra a API do Mercado Pago).
- Envio real de e-mail/Gmail (conectar/desconectar caixa em `/admin/email`).
- Submissão dos formulários de cadastro, recuperação/redefinição de senha e
  solicitação LGPD (apenas as páginas foram verificadas como públicas e
  renderizando).
- Geração real de IA em `/ia` (a página carregou; nenhuma chamada de modelo é
  feita com dados fictícios sem chave configurada).
- Benchmark de performance/carga.

## Limpeza e cuidados

- Protection Bypass for Automation **revogado** ao final; confirmado que o
  Preview voltou a responder `302` sem SSO.
- Proxy local encerrado e arquivos temporários com segredo/fixture/scripts
  removidos (fora do repositório e do Git).
- Contas e dados fictícios `pv20261215…` permanecem no Neon sandbox; a
  exclusão depende de autorização explícita e não afeta a produção.
- Nenhuma migração, variável de Production, credencial, domínio ou dado de
  cliente real foi alterado.

---

## Validação da PR #24 — regra de acesso com carência (16/12/2026)

Validação funcional da correção de login × carência em Preview isolada, sem
tocar em produção nem na `main`.

### Ambiente

| Item | Valor |
| --- | --- |
| Branch | `fix/login-grace-access-rule` (PR #24, aberta) |
| Commits validados | `66c4fa3` (inicial) e `74ffb30` (correção da tela de assinatura) |
| Deployments | Preview `dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` e `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` (`READY`) |
| Endereço final | <https://manageone-hysl73ln2-menu-flow1.vercel.app> |
| Carência | `SUBSCRIPTION_GRACE_DAYS=5` aplicada **somente** ao deployment (`vercel deploy --env`), sem alterar o escopo Preview do projeto |
| Banco | Neon sandbox (`green-cloud-51888815`, branch `production`) |
| Proteção | SSO permaneceu ativo; Protection Bypass for Automation temporário revogado ao final (0 bypasses) |
| Produção | intocada (`dpl_4bCeYsaRAUNjBmzQvbuTw9MkhmRd` / `main` sem merge) |

Sem bypass o Preview responde `302` para o SSO; com bypass, `GET /api/health`
→ `200 {"status":"ok"}`.

### Cenários fictícios (`pr24.*@manageone.test`, removidos ao final)

Cada empresa foi criada com os 7 módulos habilitados, `Membership` ativa,
`CompanySettings` e assinatura própria. Senhas fortes geradas em memória e
nunca registradas. Um funcionário com apenas `CLIENTES` liberado foi vinculado
à empresa ativa para testar os guards de módulo.

| Cenário | Assinatura | Fim do período | Esperado |
| --- | --- | --- | --- |
| `ativa` | `ATIVA` | +10 dias | liberado |
| `carencia` | `ATIVA` | −2 dias (dentro de 5) | liberado |
| `fora` | `ATIVA` | −6 dias (fora de 5) | bloqueado |
| `vencida` | `VENCIDA` | −1 dia | bloqueado |
| `cancelada` | `CANCELADA` | +10 dias | bloqueado |
| `suspensa` | `SUSPENSA` | +10 dias | bloqueado |
| `pendente` | `AGUARDANDO_PAGAMENTO` | nulo | bloqueado |
| `semperiodo` | `ATIVA` | nulo | bloqueado |

### Método e resultados

Login real via POST do Server Action de `/login` (multipart com campos ocultos
`$ACTION_*`, `origin` do Preview e `accept: text/x-component`), cookie de
sessão mantido em memória, e conferência no Neon sandbox de `Session`,
`AuditLog` (`auth.login`) e `lastLoginAt`. Redirects de rotas em streaming
foram lidos pelo payload (`NEXT_REDIRECT;replace;…`).

**Primeira execução (commit `66c4fa3`) — 47/48:** todos os cenários de login,
painel e guards passaram, mas `VENCIDA` dentro da carência falhou em
`/assinatura`. A tela usava `hasActiveAccess` direto e exibia a assinatura como
ativa (“-1 dias restantes”, sem alerta), enquanto login, painel e módulos já
estavam bloqueados por `hasModuleAccess`.

**Correção (`74ffb30`):**

- `src/app/(app)/assinatura/page.tsx` passou a usar `hasModuleAccess` (mesma
  regra única do login, guards e shell) e exibe “Em carência (venceu há N dias)”
  quando o período está dentro da tolerância.
- `src/app/(admin)/admin/empresas/[id]/page.tsx` passou a usar a mesma função
  (antes repetia a composição inline).
- Testes: regressão para `VENCIDA` dentro da carência e verificação de que a
  tela de assinatura não usa mais `hasActiveAccess` direto.

**Execução final (commit `74ffb30`) — 49/49 asserções:**

| Grupo | Resultado |
| --- | --- |
| Health check com bypass | 1/1 |
| `ativa` (login → `/painel`, painel, `/clientes`, `/assinatura`, sessão/auditoria) | 5/5 |
| `carencia` (idem + “Em carência” sem dias negativos) | 6/6 |
| `fora`, `vencida`, `cancelada`, `suspensa`, `pendente`, `semperiodo` (login → `/assinatura`; `/painel` e `/clientes` → `/assinatura`; `/assinatura` com bloqueio; sessão/auditoria) | 30/30 |
| Funcionário restrito (`/clientes` 200; `/orcamentos` → `/painel?erro=Modulo+…`) | 4/4 |
| `next` seguro (`/clientes` interno; `//evil.example` e `https://evil.example` → `/painel`) | 3/3 |

Checks locais e da PR no commit `74ffb30`: `npm test` 37 arquivos / 457 testes,
`npm run typecheck`, `npm run lint`, CI `validate`, CodeQL e Analyze (actions e
javascript-typescript) aprovados; PR aberta, `MERGEABLE`, `CLEAN`, sem merge.

### Limpeza

- Fixtures `pr24.*` removidas do Neon sandbox (0 usuários/empresas restantes;
  os 7 usuários `pv20261215.*` foram preservados).
- Protection Bypass temporário revogado, segredo e scripts temporários
  apagados; worktree temporário removido.
- Nenhum dado de Production, cobrança, e-mail ou chamada de IA foi executado.
