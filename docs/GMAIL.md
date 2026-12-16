# Caixa Gmail central da plataforma — procedimento operacional

Procedimento para conectar, testar, reconectar e desconectar a caixa
`manageone.servicess@gmail.com` usada para:
1. enviar o link de “Esqueci minha senha” (com prioridade sobre o SMTP);
2. ler metadados/trechos da Caixa de entrada em `/admin/email` e analisar
   mensagens com a IA (ação manual do administrador, com rate limit).

> **Estado atual (15/12/2026):** não configurado em Production. As quatro
> variáveis `GMAIL_*` não existem no escopo Production e a tabela
> `GmailMailbox` tem 0 linhas em Production. No Neon Sandbox existe 1 linha
> `GmailMailbox` de fixture (`pv20261215…`), que **não** deve ser apagada nem
> tratada como caixa real. Nenhum valor secreto deve ser copiado para este
> arquivo, issues, PRs, prints ou chat.

## 1. Como o código protege o token

| Etapa | Implementação | Arquivo |
| --- | --- | --- |
| Início do OAuth | rota administrativa exige `requirePlatformAdmin()`; gera `state` e `code_verifier` aleatórios (32 bytes cada) | `src/app/api/admin/gmail/connect/route.ts` |
| PKCE / CSRF | `code_challenge = S256(verifier)`; `state` e `verifier` ficam em cookies `httpOnly` de curta duração, com `sameSite=lax` e `secure` em produção | `connect/route.ts` |
| Callback | exige admin, confere `state` em tempo constante, troca `code` + `verifier` no token endpoint do Google | `src/app/api/admin/gmail/callback/route.ts` |
| Escopos | `https://www.googleapis.com/auth/gmail.readonly` e `https://www.googleapis.com/auth/gmail.send` | `connect/route.ts` |
| Persistência | grava o **refresh token cifrado** em `GmailMailbox` (e-mail único); nunca grava token em texto puro | `callback/route.ts` |
| Criptografia | AES-256-GCM com IV aleatório de 12 bytes, AAD = e-mail da caixa, prefixo `v2.`; tokens legados sem prefixo ainda são lidos até reconectar | `src/lib/services/gmail-crypto.ts` |
| Chave | `GMAIL_TOKEN_ENCRYPTION_KEY` = 32 bytes aleatórios em Base64 (44 caracteres); se ausente ou inválida, a cifragem/decifragem falha | `gmail-crypto.ts` |
| Uso | envio do link de redefinição e leitura da caixa leem o token do banco, decifram com o AAD do e-mail e renovam o access token via refresh token | `gmail-mailer.ts`, `gmail-inbox.ts` |
| Desconexão | `disconnectGmailAction` tenta revogar o token no Google (`/revoke`, best-effort) e apaga o registro local | `src/app/(admin)/admin/email/actions.ts` |

## 2. Variáveis de ambiente (escopo Production, nunca no Git)

| Variável | Origem | Observação |
| --- | --- | --- |
| `GMAIL_CLIENT_ID` | Google Cloud → Credentials → OAuth client ID (Web application) | público; vai no fluxo OAuth |
| `GMAIL_CLIENT_SECRET` | mesmo OAuth client | **secreto** |
| `GMAIL_REDIRECT_URI` | URL exata cadastrada no Google | ex.: `https://<domínio-de-produção>/api/admin/gmail/callback` (sem barra final) |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | gerada por você | 32 bytes em Base64; ex.: `openssl rand -base64 32` no terminal local, colando direto no painel da Vercel |

Regras:
- gravar no escopo **Production** (para testes, usar o escopo Preview com um
  OAuth client/redirect de Preview);
- `GMAIL_REDIRECT_URI` precisa coincidir caractere a caractere com a URI
  cadastrada no Google;
- após salvar variáveis, é necessário novo deploy para o build lê-las;
- não copiar valores para issues, prints, chat ou arquivos do repositório;
- não alterar segredos sem autorização da responsável.

## 3. Procedimento no Google Cloud (conta `manageone.servicess@gmail.com`)

1. Acesse o Google Cloud Console com `manageone.servicess@gmail.com` e
   crie/selecione um projeto (ex.: `ManageOne`).
2. **APIs & Services → Library → Gmail API → Enable**.
3. **APIs & Services → OAuth consent screen**:
   - tipo **External**;
   - nome exibível “ManageOne”;
   - e-mail de suporte e e-mail do desenvolvedor:
     `manageone.servicess@gmail.com`;
   - escopos: `.../auth/gmail.readonly` e `.../auth/gmail.send`.
4. **Modo Testing × Publish app** (decisão da responsável):
   - em modo **Testing**, adicione `manageone.servicess@gmail.com` em
     **Test users**. O Google expira refresh tokens de usuários externos após
     **7 dias** nesse modo;
   - para uso contínuo, publique o app (**Publish app**). Se o Google exigir
     verificação para o escopo restrito, siga o que for solicitado — o único
     usuário que conecta a caixa é administrador da plataforma.
5. **APIs & Services → Credentials → Create credentials → OAuth client ID →
   Web application**:
   - adicione **Authorized redirect URIs**:
     `https://<domínio-de-produção>/api/admin/gmail/callback`
     (e, se for testar em Preview, também a URI de callback da Preview);
   - copie Client ID e Client Secret apenas para o cofre/painel da Vercel.

## 4. Gravação das variáveis e publicação

```powershell
# na máquina da responsável, sem ecoar valores no histórico se possível
npx vercel env add GMAIL_CLIENT_ID production
npx vercel env add GMAIL_CLIENT_SECRET production
npx vercel env add GMAIL_REDIRECT_URI production
npx vercel env add GMAIL_TOKEN_ENCRYPTION_KEY production
```

Depois, publique somente com autorização expressa (não houve deploy em
Production nesta missão). Para conferir apenas nomes/escopos (sem valores):
`npx vercel env ls`.

## 5. Conectar a caixa

1. Entrar em `https://<domínio-de-produção>/login` como administrador da
   plataforma.
2. Abrir `/admin/email`.
3. Clicar em **Conectar Gmail da plataforma** → o navegador vai para a tela de
   consentimento do Google.
4. Entrar com `manageone.servicess@gmail.com` e aceitar **os dois escopos**
   (leitura e envio).
5. O retorno esperado é “Caixa Gmail conectada à plataforma” e a caixa aparece
   como conectada em `/admin/email`.
6. Conferir no banco (consulta somente leitura) que
   `GmailMailbox.encryptedRefreshToken` começa com `v2.` — nunca imprimir o
   token.

## 6. Teste real obrigatório (após configurar)

- [ ] `/admin/email` mostra a caixa conectada e a lista da Caixa de entrada.
- [ ] Sair e usar “Esqueci minha senha” para uma conta cujo e-mail você acessa.
- [ ] Confirmar que o e-mail chega, com remetente da caixa conectada.
- [ ] O link abre `/redefinir-senha`, redefine a senha e invalida as sessões
      antigas daquele usuário.
- [ ] Reenviar o e-mail de redefinição funciona; solicitações para e-mail
      inexistente continuam com resposta genérica.
- [ ] Conferir nos logs da Vercel que nenhum token/refresh token aparece.
- [ ] Se o app estiver em modo Testing, confirmar que o refresh token não
      expirou em 7 dias (ou publicar o app antes de depender dele).

## 7. Reconectar e desconectar

- **Reconectar:** se o token for revogado/expirado (`invalid_grant`) ou a
  chave de criptografia mudar, abra `/admin/email` e clique novamente em
  **Conectar Gmail da plataforma**. Tokens legados sem prefixo `v2.` são
  aceitos até a próxima reconexão.
- **Desconectar:** `/admin/email` → desconectar. O sistema tenta revogar o
  token no Google e remove o registro local; a recuperação de senha volta a
  depender apenas do SMTP (se configurado).
- **Troca da `GMAIL_TOKEN_ENCRYPTION_KEY`:** invalida a decifragem dos tokens
  existentes; é necessário reconectar a caixa depois da troca. Não rotacione
  segredos sem autorização da responsável.

## 8. Quando algo falha

| Sintoma | Causa provável | Ação |
| --- | --- | --- |
| `/admin/email` mostra OAuth não configurado (503) | falta `GMAIL_CLIENT_ID` ou `GMAIL_REDIRECT_URI` no ambiente | conferir nomes/escopos na Vercel e redeploy |
| Callback retorna erro de `state` | cookie expirado, domínio trocado no meio do fluxo ou tentativa repetida | iniciar novamente em `/admin/email` |
| Callback retorna erro do Google (`redirect_uri_mismatch`) | URI cadastrada diferente de `GMAIL_REDIRECT_URI` | alinhar as duas exatamente (sem barra final) |
| Callback retorna `invalid_grant`/escopo negado | usuário não aceitou os dois escopos ou app em Testing sem test user | repetir aceitando ambos os escopos; conferir Test users |
| “Esqueci minha senha” não envia | nenhuma caixa conectada e SMTP ausente | conectar a caixa (§5) ou configurar SMTP |
| Erro `GMAIL_TOKEN_ENCRYPTION_KEY ...` | chave ausente ou não tem 32 bytes em Base64 | gerar nova chave e reconectar |
| Refresh token para de funcionar após ~7 dias | app em modo Testing | publicar o app (Publish app) e reconectar |
| Caixa desconectada inesperadamente | token revogado no Google ou conta com senha alterada | reconectar em `/admin/email` |

## 9. Segurança e limites

- Nunca colocar Client Secret, refresh token, access token ou
  `GMAIL_TOKEN_ENCRYPTION_KEY` em issues, PRs, relatórios, prints ou chat.
- O escopo `gmail.readonly` é restrito; a leitura acontece somente em
  `/admin/email` (administrador da plataforma) e o envio apenas nos fluxos
  transacionais do produto (redefinição de senha).
- A análise por IA de mensagens da caixa é uma ação manual do admin, limitada
  por rate limit e registrada em auditoria; não há envio automático de
  mensagens comerciais.
- Em caso de incidente (vazamento de credencial), revogar o cliente OAuth no
  Google Cloud, desconectar a caixa em `/admin/email`, trocar os segredos no
  painel da Vercel e reconectar — somente com autorização da responsável.
- O checklist automatizado (`npm run checklist:launch`, PR #29) valida apenas
  o **formato** das variáveis Gmail/SMTP (presença das 4 ou 5 variáveis,
  `GMAIL_REDIRECT_URI` https terminando em `/api/admin/gmail/callback` e
  `GMAIL_TOKEN_ENCRYPTION_KEY` com 32 bytes em Base64), sem enviar e-mail e
  sem exibir valores; o envio real continua dependendo do teste manual da §6
  (OP-16). A ausência de Gmail e SMTP aparece como item obrigatório
  `AUSENTE` no checklist.
- Falhas de envio pelo Gmail são registradas no log do servidor com o prefixo
  `[gmail/password-reset] envio recusado` (status + detalhe truncado, sem
  token); falhas de “Esqueci minha senha” também são logadas com o prefixo
  `[forgot-password]` sem provedor/segredo. Não há alerta automático — ver
  OP-19 em [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md).

## 10. Relacionados

- [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md) (OP-01,
  OP-02, OP-16)
- [`docs/LANCAMENTO.md`](LANCAMENTO.md) §3
- [`docs/IMPLANTACAO.md`](IMPLANTACAO.md) §6
