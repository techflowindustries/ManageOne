# Etapa 6 — Auditoria inicial (WhatsApp Cloud API, inbox, IA e automação comercial)

- **Data:** 2026-12-17
- **Branch:** `feature/manage-one-whatsapp-attendance` (criada a partir de `feature/manage-one-business-management`, Etapa 5; não de `main`)
- **Escopo:** webhooks, criptografia de tokens, criptografia/assinatura, IA (provider, policy, guarda de saída, observabilidade), rate limit, permissões, auditoria, UI e navegação existentes.
- **Regra desta etapa:** nenhuma alteração em Production, nenhum commit na `main`, sem credenciais/segredos, sem migrations destrutivas, sem envio real de mensagens nos testes, sem dados fictícios ou botões vazios. Este documento consolida a auditoria feita **antes** de qualquer alteração de código.

## 1. O que já existia e foi reutilizado

- **Autenticação e permissão:** `requireModule`, `requireManager`, `getSession`, `canAccessModule`, `isManager`. `companyId`/`userId` sempre da sessão.
- **Padrão de criptografia:** `src/lib/services/gmail-crypto.ts` (AES-256-GCM, chave Base64 de 32 bytes via env, prefixo de versão e AAD autenticado) serviu de modelo para o token do WhatsApp com chave própria.
- **Webhook seguro:** `src/app/api/webhooks/mercadopago/route.ts` já aplicava defesa em camadas (assinatura HMAC, `timingSafeEqual`, deduplicação por evento, `no-store`, 2xx/401/5xx) — padrão seguido no webhook do WhatsApp.
- **IA:** `getAiProvider().complete`, `evaluateUserRequest` (injeção, execução arbitrária, cross-tenant, segredos, intenção financeira, fora do escopo), `guardModelOutput`, `redactSecrets`, `recordAiUsageLog` com metadados sanitizados e `AiUsageLog` por empresa/usuário.
- **Rate limit:** `consumeRateLimit` atômico no PostgreSQL (usado em login/IA) — reutilizado para limitar respostas automáticas da IA por empresa.
- **Auditoria:** `audit()` append-only com `companyId`/`actorUserId`; nunca recebe senhas/tokens/conteúdo.
- **Multi-tenant no banco:** migrations anteriores com FKs compostas `(companyId, id)` e FKs de membership `(companyId, userId)`.
- **Módulos e UI:** `ModuleKey` com 11 chaves (incluindo as 4 da Etapa 5), `equipe/modules.ts`, `equipe/actions.ts`, `validation/operations.ts`, `labels.ts`, `navigation.ts`, `app-shell.tsx`, `robots.ts`; componentes `Card`, `Field/Input/Select/Textarea`, `Badge`, `StatTile`, `PageHeader`, `EmptyState`, `ActionFeedback` e o padrão `useActionState` das telas da Etapa 5.
- **Erros de unicidade:** `isUniqueConstraintError` (P2002) para transformar corrida de cadastro em erro de campo.

## 2. Lacunas encontradas e classificação

| # | Severidade | Achado | Impacto | Remediação prevista |
|---|---|---|---|---|
| W1 | Alta (escopo) | Não existe integração com a WhatsApp Cloud API: nenhuma conta, webhook, envio ou recebimento. | Atendimento pelo WhatsApp fora do sistema. | Conta por empresa com Phone Number ID, access token cifrado, verify token em hash, webhook de verificação e eventos. |
| W2 | Alta (escopo) | Sem inbox: nenhuma conversa, contato, mensagem ou histórico unificado. | Sem rastreabilidade do atendimento. | Modelos `WhatsAppContact`, `WhatsAppConversation`, `WhatsAppMessage` e tela `/whatsapp` com lista, histórico e resposta manual. |
| W3 | Alta (escopo) | Sem automação comercial: nenhuma resposta para primeira mensagem ou palavra-chave. | Contatos sem retorno inicial e sem triagem. | `WhatsAppAutomation` com gatilhos `PRIMEIRA_MENSAGEM`/`PALAVRA_CHAVE`, comparação sem acentos/maiúsculas e prioridade para palavra-chave. |
| W4 | Alta (escopo) | Sem IA no WhatsApp: nenhuma resposta automática com as proteções da plataforma. | Atendimento inicial lento ou exposto a prompt malicioso. | Resposta opcional (`aiAutoReply`) usando provider existente + `evaluateUserRequest` + `guardModelOutput` + `recordAiUsageLog` sem logar conteúdo. |
| W5 | Alta (segurança) | Webhook novo sem segredo permitiria forjar mensagens e gravar dados. | Injeção de mensagens/contatos e abuso de IA. | `POST` exige `x-hub-signature-256` (HMAC-SHA256 do corpo bruto com `WHATSAPP_APP_SECRET`, `timingSafeEqual`); sem segredo responde 503 (fail-closed). `GET` só devolve challenge quando o hash do verify token pertence a conta ativa. |
| W6 | Alta (segurança) | Access token da Meta é credencial de envio de mensagens; texto puro no banco vazaria em backup/consulta. | Envio indevido em nome da empresa. | AES-256-GCM com chave própria (`WHATSAPP_TOKEN_ENCRYPTION_KEY`) e AAD = Phone Number ID; verify token apenas SHA-256; nada é reexibido após salvar. |
| W7 | Alta (corridas) | Reentrega de webhook pela Meta poderia duplicar mensagens, notificações e respostas automáticas. | Mensagens repetidas e custo de IA duplicado. | Deduplicação por `(companyId, waMessageId)` (checagem + unique no banco), eventos de status por `waMessageId`. |
| W8 | Média (atendimento) | Automação/IA respondendo durante atendimento humano atrapalharia o atendente. | Respostas concorrentes e confusão com o cliente. | Status `EM_ATENDIMENTO` (assumir atendimento) pausa automações e IA; `ENCERRADA` reabre como `ABERTA` em nova mensagem do contato. |
| W9 | Média (provedor) | Chamadas à Graph API sem timeout/tratamento de erro poderiam travar o webhook ou simular envio. | Webhook lento e mensagens "enviadas" sem confirmação. | Fetch injetável com `AbortController` (timeout), códigos de erro sanitizados, mensagem `FALHA` com `errorCode` e nenhum envio simulado. |
| W10 | Média (permissões) | `ModuleKey` não possui chave para o WhatsApp; configuração e automações precisam de perfis distintos. | Módulo não liberável por perfil / funcionário poderia alterar credenciais. | Novo `ModuleKey.WHATSAPP` na Equipe/navegação/robots; configuração e automações restritas a `isManager`; atendimento (assumir/encerrar/reabrir) com regra de responsável/gestor. |
| W11 | Média (integridade) | Sem tabelas/constraints para o domínio, haveria risco de vínculo cruzado entre empresas. | Contato ligado a cliente de outra empresa, conversa com contato de outra empresa, autor fora da empresa. | 5 tabelas com `@@unique([companyId, id])`, FKs compostas e FKs de membership; migration aditiva. |
| W12 | Baixa (testes/observabilidade) | Nenhum teste para webhook, deduplicação, automação, IA no WhatsApp, envio manual e contrato SQL. | Regressões de segurança/isolamento passariam despercebidas. | 3 arquivos de teste novos (68 testes) + contrato de migration (1 teste). |

## 3. Decisões de permissão

- **`WHATSAPP` (módulo):** leitura do inbox, resposta manual, assumir/encerrar/reabrir e marcar como lida liberados a quem tem o módulo.
- **Configuração da conta e automações:** restritas a `isManager` (proprietário/administrador) no servidor.
- **Encerrar/assumir:** funcionário só assume conversa sem responsável e só encerra conversa sob sua responsabilidade; gestor pode assumir/encerrar qualquer conversa da empresa.
- **Webhook:** público apenas para a Meta, autenticado por assinatura HMAC; identificação da empresa vem do `phoneNumberId` cadastrado (nunca de parâmetro do cliente).

## 4. Ambientes e limites desta validação

- **Local/CI:** testes unitários com mocks estritos e fetch da Graph API injetado; PostgreSQL 18.7 isolado em WSL (`manageone_staging`).
- **Envio real de WhatsApp:** depende de conta/credenciais da Meta (WhatsApp Business) a serem autorizadas pelo proprietário. Sem elas, a tela indica indisponibilidade e os testes usam mocks — nenhuma mensagem real é enviada.
- **Neon sandbox via workflow:** continua bloqueado pelo portão `scripts/sandbox-db-check.mjs` (secret aponta para banco com empresas reais — exit 3).
- **Preview Vercel:** somente sem `--prod`; validação autenticada depende de login do proprietário (Deployment Protection).
- **Production:** nenhuma operação executada, nenhuma migration aplicada, nenhuma variável/credencial alterada.
