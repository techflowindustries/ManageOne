# Etapa 6 — WhatsApp Cloud API, inbox, IA e automação comercial (documentação técnica)

Documentação técnica da integração WhatsApp Cloud API, da migration
`20261217180000_whatsapp_commercial` e das telas/rotas criadas. Este documento
**não** contém segredos.

## 1. Visão geral

| Recurso | Rota/arquivo | `ModuleKey` | Quem pode usar | Auditoria |
|---|---|---|---|---|
| Inbox e conversas | `/whatsapp` | `WHATSAPP` | Módulo liberado | — |
| Responder mensagem (envio manual) | action `sendWhatsAppMessageAction` | `WHATSAPP` | Módulo (funcionário só se a conversa não estiver com outro; gestor sempre) | `whatsapp.message_sent` / `whatsapp.message_failed` (sem texto) |
| Assumir atendimento | action `takeConversationAction` | `WHATSAPP` | Módulo (funcionário só se a conversa não estiver com outro) | `whatsapp.conversation_assumed` |
| Encerrar / reabrir / marcar lida | actions | `WHATSAPP` | Responsável ou gestor / gestor / módulo | `whatsapp.conversation_closed`, `whatsapp.conversation_reopened` |
| Configurar conta | action `saveWhatsAppAccountAction` | `WHATSAPP` | `isManager` | `whatsapp.account_saved` (sem tokens) |
| Automações comerciais | actions `create/toggle/deleteWhatsAppAutomationAction` | `WHATSAPP` | `isManager` | `whatsapp.automation_created/_paused/_resumed/_deleted` (sem texto da resposta) |
| Webhook da Meta | `/api/webhooks/whatsapp` (GET/POST) | — | Meta, autenticado por assinatura | — |

## 2. Variáveis de ambiente (fail-closed)

| Variável | Uso | Sem ela |
|---|---|---|
| `WHATSAPP_APP_SECRET` | Valida `x-hub-signature-256` (HMAC-SHA256 do corpo bruto). | `POST /api/webhooks/whatsapp` responde 503; a tela mostra aviso de webhook desligado. |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | Chave AES-256 (32 bytes em Base64) para cifrar o access token da conta e derivar o pepper do HMAC do verify token (separação de domínio). | Nenhuma configuração é salva (a action retorna erro), o envio falha como `token_unavailable` e o GET de verificação do webhook responde 503. |
| `WHATSAPP_GRAPH_VERSION` | Versão da Graph API (padrão `v21.0`; só aceita `vN.N`). | Usa `v21.0`. |

O webhook não usa `CRON_SECRET` nem sessão. Cada empresa cadastra o próprio
verify token; apenas o HMAC-SHA256 com pepper derivado do ambiente é persistido
para novos tokens (hashes legados SHA-256 sem pepper continuam aceitos na
verificação e são atualizados no primeiro GET válido).

## 3. Modelo de dados e migration

Migration aditiva `prisma/migrations/20261217180000_whatsapp_commercial/migration.sql`
(181 linhas, sem `DROP`, `TRUNCATE` ou alteração de dados existentes).

**Novo valor de enum:** `ModuleKey.WHATSAPP`.

**Novos enums:** `WhatsAppConversationStatus` (`ABERTA`, `EM_ATENDIMENTO`,
`ENCERRADA`), `WhatsAppMessageDirection` (`INBOUND`, `OUTBOUND`),
`WhatsAppMessageSender` (`CONTATO`, `EQUIPE`, `IA`, `AUTOMACAO`),
`WhatsAppMessageStatus` (`RECEBIDA`, `ENVIADA`, `ENTREGUE`, `LIDA`, `FALHA`),
`WhatsAppAutomationTrigger` (`PRIMEIRA_MENSAGEM`, `PALAVRA_CHAVE`).

**Tabelas novas (5):**

- `WhatsAppAccount` — uma por empresa (`companyId` único); `phoneNumberId`
  único globalmente; `encryptedAccessToken` (AES-256-GCM); `verifyTokenHash`
  (HMAC-SHA256 com pepper de ambiente; hashes legados SHA-256 aceitos e
  atualizados; único); `aiAutoReply`, `active`, `businessAccountId`,
  `displayPhoneNumber`.
- `WhatsAppContact` — `@@unique([companyId, phone])`; vínculo opcional a
  `Customer` da mesma empresa.
- `WhatsAppConversation` — uma por contato/empresa (`@@unique([companyId, contactId])`);
  `status`, `assignedToId`, `unreadCount`, `lastMessageAt`,
  `lastMessagePreview`.
- `WhatsAppMessage` — `@@unique([companyId, waMessageId])` para deduplicação;
  direção, remetente, status, tipo, corpo, autor (`authorUserId`) e
  `errorCode`.
- `WhatsAppAutomation` — `name`, `trigger`, `keywords String[]`, `replyText`,
  `active`.

### Integridade multiempresa

- Todas as tabelas têm `companyId` com FK para `Company` (`onDelete: Cascade`)
  e índice único composto `@@unique([companyId, id])`.
- FKs compostas impedem vínculo cruzado:
  - `WhatsAppContact (companyId, customerId) → Customer(companyId, id)`;
  - `WhatsAppConversation (companyId, contactId) → WhatsAppContact(companyId, id)`;
  - `WhatsAppMessage (companyId, conversationId) → WhatsAppConversation(companyId, id)`.
- FKs de membership: `WhatsAppConversation.assignedToId` e
  `WhatsAppMessage.authorUserId` precisam existir em
  `Membership(companyId, userId)`.

## 4. Webhook (`/api/webhooks/whatsapp`)

### GET — verificação

1. `hub.mode` precisa ser `subscribe`.
2. Sem `WHATSAPP_TOKEN_ENCRYPTION_KEY` válida, a verificação fica desligada
   (503, fail-closed) — não há aceite de hash sem pepper.
3. `hub.verify_token` (até 200 caracteres) é transformado em HMAC-SHA256 com
   pepper derivado da chave de ambiente e comparado ao `verifyTokenHash` de
   uma conta ativa. Se não houver correspondência, o hash legado SHA-256 é
   consultado para contas cadastradas antes do HMAC; ao casar, o hash é
   atualizado para HMAC (sem alterar o token da conta).
4. `hub.challenge` (até 256 caracteres `[A-Za-z0-9._-]`) é devolvido em texto
   puro (200). Token desconhecido → 403; parâmetros inválidos → 400.

### POST — eventos

1. Sem `WHATSAPP_APP_SECRET` → 503. Corpo acima de 1 MB → 413.
2. `x-hub-signature-256` precisa ser `sha256=<HMAC-SHA256(corpo bruto, segredo)>`
   comparado em tempo constante; inválida/ausente → 401.
3. JSON malformado → 400 (mesmo com assinatura válida).
4. O payload é interpretado por `parseWhatsAppWebhook` (Zod + extração
   defensiva): apenas `field = "messages"` com `metadata.phone_number_id`;
   contatos (`wa_id`, `profile.name`), mensagens (texto, botão, resposta
   interativa, legenda de mídia ou marcador do tipo) e status
   (`delivered → ENTREGUE`, `read → LIDA`, `failed → FALHA` com código).
5. `processWhatsAppWebhook` resolve a empresa pelo `phoneNumberId` de conta
   **ativa**; eventos de número desconhecido são ignorados. Cada mensagem é
   processada isoladamente (erro em uma não impede as demais) e erros são
   logados apenas com empresa/ids, sem corpo de mensagem ou token.
6. Resposta 200 `{ received: true, messages, statuses }`; falha inesperada → 500
   para a Meta reenviar.

## 5. Ingestão, automação, IA e atendimento humano

Arquivo: `src/lib/whatsapp/service.ts`.

1. **Deduplicação:** `waMessageId` já existente na empresa encerra o
   processamento; corrida é resolvida pela unique `(companyId, waMessageId)`
   (P2002 tratado como duplicata).
2. **Contato e conversa:** `upsert` por `(companyId, phone)` e
   `(companyId, contactId)`. Mensagem recebida incrementa `unreadCount`, atualiza
   `lastMessageAt`/`lastMessagePreview` e é gravada como `INBOUND/CONTATO/RECEBIDA`.
3. **Conversa encerrada:** nova mensagem do contato reabre como `ABERTA`.
4. **Atendimento humano:** se a conversa está `EM_ATENDIMENTO`, nada é
   respondido automaticamente (automações e IA pausadas).
5. **Automação comercial:** busca automações ativas da empresa (ordem de
   criação). Palavra-chave tem prioridade sobre primeira mensagem; comparação
   sem acentos/maiúsculas por `includes`; primeira mensagem vale quando a
   conversa ainda não tinha mensagens.
6. **IA automática (`aiAutoReply`):**
   - `evaluateUserRequest(texto, { allowedTopicsOnly: false })` bloqueia
     injeção de prompt, execução arbitrária, cross-tenant, pedido de segredos e
     intenção financeira antes de chamar o modelo;
   - `consumeRateLimit("whatsapp-ai:<companyId>", 30, 300)` limita respostas por
     empresa;
   - governança/cota: bloqueia quando `AiSettings.enabled === false` ou o módulo
     `IA` está desabilitado; reserva atômica de 1 mensagem na cota mensal da
     empresa (`CompanySettings.aiMonthlyLimit`, padrão 100, em `AiUsage`), com
     devolução em falha/exceção do provedor — compartilhando a cota com o
     orquestrador de IA;
   - `getAiProvider().complete` com prompt de atendimento restrito (sem
     ferramentas e sem dados internos) e `maxTokens: 256`;
   - `guardModelOutput` bloqueia vazamento de instruções e alegações falsas;
     `redactSecrets` remove segredos;
   - `recordAiUsageLog` grava provedor/modelo/status/tokens/duração e endpoint
     `whatsapp-auto-reply` — nunca o texto do cliente;
   - se política/guarda/limite/provedor falhar, nenhuma resposta é enviada (o
     contato fica para atendimento humano).
7. **Envio (`deliverOutboundMessage`):** decifra o token com AAD =
   `phoneNumberId` e chama `sendWhatsAppTextMessage` (Graph API
   `POST /{version}/{phoneNumberId}/messages`, timeout 10 s). Registra a
   mensagem como `ENVIADA` (com `waMessageId`) ou `FALHA` (com `errorCode`,
   ex.: `token_unavailable`, `131047`, `timeout`, `network_error`). Falha nunca
   é mascarada como sucesso.
8. **Status:** atualizações da Meta alteram `status` de mensagens `OUTBOUND`
   da mesma empresa pelo `waMessageId` (`FALHA` registra o código).

### Envio manual

`sendManualWhatsAppMessage` revalida a conversa dentro de `companyId`, exige
conta **ativa**, normaliza o telefone do contato e grava a mensagem como
`OUTBOUND/EQUIPE/ENVIADA` com `authorUserId` da sessão. Sem conta ativa retorna
`not_configured` (a tela mostra indisponibilidade — não há simulação).
A action `sendWhatsAppMessageAction` verifica a posse da conversa antes de
enviar: funcionário não envia em conversa em atendimento por outro membro.

O webhook limita o corpo em **bytes UTF-8** (`Buffer.byteLength`, 1 MB), e não
em unidades UTF-16 da string, antes de validar HMAC e JSON.

## 6. Segurança

- `companyId`/`userId` sempre da sessão (actions) ou derivados do
  `phoneNumberId` cadastrado (webhook); nenhuma empresa vem do cliente.
- Tokens: access token cifrado com AES-256-GCM (`wa1.` + iv + tag +
  ciphertext, Base64), AAD = Phone Number ID (trocar o Phone Number ID exige
  novo token); verify token só como HMAC-SHA256 com pepper derivado da chave
  de ambiente (sem novo segredo; hash legado SHA-256 apenas para
  compatibilidade de verificação e atualização oportunista); campos de token
  nunca são selecionados para exibição nem colocados em auditoria/log.
- `x-hub-signature-256` em tempo constante; challenge só com verify token válido.
- Validação Zod estrita de conta, mensagem (1–4096), conversa, automação
  (nome 2–120, gatilho enum, até 20 palavras-chave de 60 caracteres, resposta
  1–4096) e ids.
- Limite de 1 MB no webhook e 4096 caracteres por mensagem.
- `robots.ts` bloqueia `/whatsapp`; navegação e ícone `MessageCircle`.

## 7. Interface (`/whatsapp`)

- **Cabeçalho/indicadores:** conversas abertas, em atendimento, recentes e
  status da conta. Aviso quando `WHATSAPP_APP_SECRET` está ausente.
- **Configuração (gestor):** Phone Number ID, Business Account ID, número
  exibido, access token, verify token, `aiAutoReply` e `active`. URL de retorno
  exibida = `${APP_URL}/api/webhooks/whatsapp`.
- **Inbox:** lista com responsável, prévia, status e não lidas; painel da
  conversa com histórico (remetente, autor, status de saída), assumir/encerrar/
  reabrir/marcar lida e formulário de resposta (desabilitado sem conta ativa).
- **Automações (gestor):** listar, criar, pausar/reativar e remover (com
  confirmação).

## 8. Testes

- `tests/whatsapp-core.test.ts` (17): config fail-closed, assinatura HMAC,
  parsing do payload, automação (prioridade/acentos/pausadas), criptografia
  AES-GCM (AAD/chave/tamper), HMAC-SHA256 do verify token com pepper de
  ambiente (determinístico, muda com a chave, recusa sem chave) e hash legado,
  Graph API (sucesso, código de erro sem token, timeout/rede, parâmetros
  inválidos).
- `tests/whatsapp-service.test.ts` (24): deduplicação (checagem + P2002),
  automação de primeira mensagem, ausência de resposta, pausa em atendimento
  humano, reabertura de conversa encerrada, IA (sucesso sem logar conteúdo,
  política, guarda de saída, timeout, rate limit), falha de envio, falta de
  chave, webhook com número desconhecido/status/isolamento de erro, envio
  manual (isolamento por empresa, sem conta, sucesso, falha, validação).
- `tests/whatsapp-routes-actions.test.ts` (39): GET/POST do webhook
  (503/401/400/403/200/500, hash legado atualizado para HMAC, GET 503 sem
  chave), salvar conta (permissão, tokens obrigatórios, cifragem/HMAC, troca
  de Phone Number ID, manter tokens, chave ausente inclusive só no verify
  token, P2002), envio manual, atendimento humano, automações e auditoria sem
  segredos.
- `tests/tenant-integrity-migrations.test.ts`: contrato SQL da migration.

## 9. Bloqueios externos

- **Credenciais Meta/WhatsApp Business:** o envio real e o recebimento de
  eventos dependem de conta Meta, App Secret e access token autorizados pelo
  proprietário. Nada foi cadastrado em Production; os testes usam mocks e a
  tela informa indisponibilidade quando a conta não existe/está inativa.
- **Preview autenticado:** a URL de Preview fica sob Deployment Protection
  (login do proprietário).
