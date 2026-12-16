# Testes e verificação

## Automatizados

```bash
npm test          # Vitest: 37 arquivos / 452 testes na sandbox (f91a9cf);
                  # 457 na PR #24; 471 na PR #27 (cron); 484 na PR #28 (IA)
npm run checklist:launch  # checklist automatizado de lançamento (PR #29; ver abaixo)
npm run typecheck # tsc --noEmit
npm run lint      # ESLint 9 (flat config em eslint.config.mjs)
npm run build     # build de produção
```

| Arquivo | O que cobre |
| --- | --- |
| `tests/format.test.ts` | `parseCents` e `parseMoneyCents` (pt-BR, ponto decimal, vazio = 0, negativo/ inválido = erro), `parseQuantity`, moeda BRL, conversão UTC ↔ America/Sao_Paulo, agrupamento de mês no fuso local, iniciais, truncamento, numeração |
| `tests/password.test.ts` | hash scrypt (parâmetros, salt aleatório), verificação correta/incorreta, hash malformado sem exceção |
| `tests/permissions.test.ts` | proprietário/administrador/funcionário, módulo desligado bloqueando inclusive o dono, liberação individual, `safeNextPath` contra redirecionamento aberto, gestão de equipe (ninguém altera o proprietário ou o próprio acesso, administrador não gerencia administrador, só o proprietário cria administradores) |
| `tests/client-ip.test.ts` | `resolveClientIp`: Vercel usa `x-real-ip`/fallback do `x-forwarded-for`; fora da Vercel só confia com `TRUST_PROXY=1`; fora disso `"local"`; só aceita IP válido |
| `tests/validation.test.ts` | cadastro (e-mail normalizado, confirmação, força da senha, senha limitada), cliente, agendamento (data/hora), orçamento com ao menos um item e teto de 200 itens, movimentação com motivo, ordem, equipe sem papel `PROPRIETARIO`, `toFieldErrors` |
| `tests/operations-rules.test.ts` | transições de status de agendamento (cancelar/falta/reabrir só gestor; sem saltos), `parsePage` com teto, `sanitizeSearch`, detecção de violação única `P2002` |
| `tests/csv.test.ts` | aspas duplicadas, separador e quebra de linha dentro do campo, neutralização de fórmulas (`=`, `+`, `-`, `@`), dinheiro e data/hora |
| `tests/report-range.test.ts` | presets mês/30/90/ano com datas determinísticas e fallback para mês atual |
| `tests/ai-limit.test.ts`, `tests/ai-tools.test.ts`, `tests/ai-tools-runner.test.ts`, `tests/ai-security.test.ts` | saldo mensal e bloqueio no limite; allowlist de ferramentas de IA, confirmação explícita para escrita, isolamento entre empresas, bloqueio de operações financeiras e de segredos, guarda de saída e prompt do sistema |
| `tests/payments-*.test.ts` | renovação mensal, tolerância, exclusividade de modo e regra única `hasModuleAccess` (carência no login, na sessão, no shell e na tela `/assinatura` — PR #24); criação/cancelamento/recorrência com banco e provedor simulados; separação sandbox × produção (fail-closed); webhook (HMAC, dedupe, tópicos), Orders API, mapeamento de status, ativação idempotente, cursor de conciliação, cliente sem credencial |
| `tests/cron-payments-route.test.ts` | rota `GET /api/cron/payments` com mocks (PR #27, 19 testes): `503` sem `CRON_SECRET`, `401` com credencial errada, `Authorization: Bearer`/`x-cron-secret`, recorrência `CARD_RECURRING` (lote de 50), cursor Pix (keyset, compare-and-set, avanço só após o lote), expiração de `PENDENTE` vencida, idempotência/concorrência, falhas do provedor e auditoria `payments.reconciliation_run` |
| `tests/ai-service.test.ts` | `src/lib/services/ai.ts` com mocks (PR #28, 32 testes): contexto da sessão, `not-configured`, política (`prompt_injection`, `cross_tenant`, `secret_request` inclusive `gsk_`), cota mensal (padrão 100, limite 0/atingido, reserva atômica, estorno), tokens, payload, histórico (8 mensagens), redação de segredo, isolamento por `companyId`, HTTP 429/500/503, erro de rede, timeout, JSON inválido, conteúdo vazio, guarda de saída e propostas, `confirmAiAction`, `getConversation`/`resetConversation` |
| `tests/pix-rules.test.ts`, `tests/pix-signature.test.ts` | regras do Pix legado (decisão de ativação, valor, período) e validação HMAC do webhook Pix (manifesto, tolerância, replay) |
| `tests/preview-safety.test.ts` | guard fail-closed do banco em Preview (`PREVIEW_DATABASE_ISOLATED`) |
| `tests/tenant-integrity-migrations.test.ts` | constraints de vínculo por empresa nas migrações |
| `tests/tenant-session.test.ts`, `tests/tenant-actions-isolation.test.ts`, `tests/tenant-financial-isolation.test.ts` | sessão e guards reais (cookie opaco validado por hash, sessão expirada, usuário inativo, vínculo ativo, assinatura/módulo/permissão); isolamento multi-tenant nas Server Actions operacionais (clientes, lembretes, orçamentos, ordens, agenda, estoque, equipe) com IDs/`companyId` de outra empresa e `updateMany` condicionado; cobrança, exportação de relatórios e ações administrativas usando sempre a empresa da sessão e exigindo gestor/admin da plataforma |
| `tests/services-performance.test.ts` | regressão das otimizações de consulta: aggregates de receita de orçamento/OS no mesmo `Promise.all` do dashboard, lookups de serviço/usuário em paralelo no relatório operacional e contagem+soma de orçamentos parados em um único aggregate nos insights |
| `tests/gmail-crypto.test.ts` | AES-256-GCM do token Gmail com AAD do e-mail da caixa, recusa de AAD diferente, leitura de token legado, adulteração detectada |
| `tests/gmail-html.test.ts`, `tests/gmail-flows.test.ts` | decodificação de entidades HTML do corpo do Gmail em passada única (sem dupla decodificação de `&amp;lt;`; entidades desconhecidas/fora do intervalo ficam literais) e fluxos da caixa Gmail com rede/banco simulados (escopos, `invalid_grant`, envio do link de redefinição sem vazar tokens em log) |
| `tests/privacy-identity.test.ts` | métodos permitidos de verificação de identidade LGPD, normalização da evidência resumida e leitura do metadata de auditoria |

Os testes não usam banco nem rede: cobrem regras puras extraídas para `src/lib/*` (por exemplo `permissions.ts`, `csv.ts`, `report-range.ts`, `ai-limit.ts`, `appointment-status.ts`, `pagination.ts`, `prisma-errors.ts`, `privacy-identity.ts`) e serviços de pagamento, sessão/actions multi-tenant, relatórios e dashboard com banco/provedor simulados. O alias de Vitest substitui `server-only` por um stub (`tests/stubs`). Nenhum teste toca o banco de produção, o Mercado Pago real ou credenciais reais.

O workflow `.github/workflows/preview-quality-checks.yml` roda a cada push/PR para `sandbox/mercadopago` (e em PRs para `main`): `npm ci`, `npm audit --audit-level=high`, `prisma validate`, `prisma migrate deploy` em um PostgreSQL descartável, verificação das constraints de vínculo por empresa, teste de concorrência da ativação de pagamento, `typecheck`, `lint` (ESLint) e `npm test`.

## Verificação manual recomendada

1. **Site público**: home, preços, FAQ, páginas legais (avisos de dados pendentes).
2. **Cadastro**: criar empresa → onboarding → assinatura em `AGUARDANDO_PAGAMENTO` → acesso aos módulos bloqueado.
3. **Pix**: copiar o código, conferir valor e recebedor; sem a imagem original, confirmar que aparece o aviso.
4. **Admin global**: entrar com a conta criada por `admin:create`, aprovar o pagamento em `/admin/empresas/[id]` e confirmar que a empresa passa a acessar os módulos e recebe notificação.
5. **Módulos**: criar serviço → agendar → concluir; criar orçamento com itens e aprovar; criar produto e dar entrada/saída até cruzar o mínimo; abrir ordem e atribuir a um funcionário; gerar lembrete; exportar CSV.
6. **Equipe**: criar funcionário com módulos limitados, entrar com ele e confirmar que só vê o liberado; desativar e confirmar que a sessão cai.
7. **Segurança**: trocar senha encerra outras sessões; URLs de outra empresa não são acessíveis; tentar acessar `/admin` sem `isPlatformAdmin` redireciona. Com um administrador logado, envie `membershipId` do proprietário para `resetMemberPasswordAction` e confirme que o servidor recusa.
8. **IA**: sem chave, a página mostra “IA não ativada”; com chave, a resposta cita apenas dados do snapshot e o consumo aparece na barra mensal.
9. **Suporte e administração**: abrir chamado em `/suporte` e acompanhar em `/admin/suporte`; verificar identidade de uma solicitação LGPD em `/admin/solicitacoes/[id]` informando método e evidência, e conferir no comprovante/PDF; conectar e desconectar a caixa Gmail em `/admin/email` (quando `GMAIL_*` estiver configurado).

## Último resultado registrado (16/12/2026 — missão 2)

Resultados por branch/PR (todos sem merge; a `main` segue em `ff36a21`). A base é a `sandbox/mercadopago` (`f91a9cf`).

- `npx vitest run`: 37 arquivos / **452 testes** na `sandbox/mercadopago` (`f91a9cf`); 37 arquivos / **457 testes** no branch `fix/login-grace-access-rule` (`74ffb30`, PR #24), com `hasModuleAccess`, a regressão de `VENCIDA` dentro da carência e a verificação de que a tela `/assinatura` usa a regra única; 38 arquivos / **471 testes** no branch `test/cron-reconciliation-coverage` (`711672f`, PR #27), com 19 testes novos da rota de cron; 38 arquivos / **484 testes** no branch `test/ai-service-coverage` (`bba6656`, PR #28), com 32 testes novos de `ai.ts` (mocks, sem chamadas pagas). No branch `feat/launch-checklist` (`5f9348a`, PR #29) a base de 452 testes permanece e o script `.mjs` é validado separadamente.
- `npx tsc --noEmit`: sem erros (nos branches das PRs #24, #27, #28 e #29).
- `npm run lint`: 0 erros e 0 avisos (ESLint 9.39.5 + `eslint-config-next` 15.5.29; o npm exibe aviso de que o ESLint 9 não tem mais suporte e a config do Next 15 ainda não aceita ESLint 10).
- `npx prisma validate`: schema válido (resta apenas o aviso de depreciação de `package.json#prisma`, previsto para remoção no Prisma 7).
- `npm audit --audit-level=high`: 0 vulnerabilidades na `sandbox/mercadopago` e no branch da PR #24.
- `npm run build` (produção): compilação concluída com as rotas do App Router, incluindo `robots.txt` e `sitemap.xml` (verificado no commit `66c4fa3`); reexecutado em 16/12/2026 na sandbox para o benchmark — `Compiled successfully in 7.6s`, First Load JS compartilhado **103 kB** (chunks 46,6 kB + 54,2 kB), rotas dinâmicas ~103–121 kB, `/assinatura` 128 kB, `/cadastro` e `/onboarding` 143–144 kB, único aviso `package.json#prisma` depreciado.
- CI: PR #23 (merge em `sandbox/mercadopago`, `f91a9cf`) com `validate`, CodeQL e Analyze verdes; PR #24 (`0993b94`), #25 (`6c4adf0`), #26 (`cf7b543`), #27 (`711672f`) e #28 (`bba6656`) com `validate`, CodeQL e Analyze verdes; PR #29 (`feat/launch-checklist`) teve 1 alerta alto do CodeQL (`js/clear-text-logging` em `scripts/launch-checklist.mjs`, linha 800) por interpolar campos de resposta HTTP no relatório, corrigido em `5f9348a` com mensagens estáticas derivadas de booleanos (checks reconferidos após o push). Anteriormente, PR #20 verde (corrigido `js/double-escaping` em `src/lib/services/gmail-inbox.ts`).
- Preview da Vercel: validação funcional executada no Preview do commit `10ab7c7` (`dpl_98NLoBBXoDX6LnK4V3NfN4deieiT`, <https://manageone-jwvfl3yug-menu-flow1.vercel.app>) com banco Neon sandbox, SSO preservado e bypass temporário revogado ao final — matriz HTTP 152/152, UI 43/43 e fluxo completo do simulador de assinatura. Em 16/12/2026 a PR #24 foi validada em Previews próprias (`dpl_83867ihHdHFJ51K1aQnUMtpF3Z4d` em `66c4fa3` e `dpl_D15u4jKZb9T5nPQaheVmYBZsrmgV` em `74ffb30`) com `SUBSCRIPTION_GRACE_DAYS=5` apenas no deployment: 47/48 na primeira execução, correção da divergência de `VENCIDA` na tela `/assinatura` e **49/49** na execução final (login × painel × guards × `/assinatura`, cenários de assinatura, funcionário restrito e `next` seguro), com fixtures `pr24.*` removidas do sandbox e bypass revogado. Detalhes no `docs/VALIDACAO-FUNCIONAL-PREVIEW.md` do branch da PR #24.
- Backup/restauração: teste técnico executado em 16/12/2026 em branch descartável do Neon sandbox (dados fictícios) — exportação lógica, cifragem AES-256-GCM + SHA-256, restauração após 16 migrações e validação (31 tabelas, 336 linhas, 67 FKs, 0 órfãos, contagens e hashes idênticos, restauração total em ~2,5 s); scripts da VPS corrigidos na PR #26 (`cf7b543`). Detalhes em [`docs/BACKUP-RECUPERACAO.md`](BACKUP-RECUPERACAO.md) §7.
- **Performance (benchmark local isolado, banco sandbox somente leitura):** `EXPLAIN (ANALYZE, BUFFERS)` + 5 execuções de 19 consultas representativas. `SELECT 1` ~13,9 ms (round-trip de rede); tempo de plano 0,03–1,73 ms; medianas 13,6–16,4 ms dominadas pela rede; planos usaram índice (Seq Scan apenas em tabelas minúsculas). Volume do sandbox: `AuditLog` 113, `CompanyModule` 56, `Session` 46, `Payment` 22, `Notification` 17, `User` 10. Índices por tabela: `Payment` 8, `Product` 6, `Subscription` 6, `Appointment` 5, `Customer` 5, `Quote` 5, `WebhookEvent` 5, `WorkOrder` 5, `AuditLog` 4, `Session` 4. Estatísticas `Appointment seq:192/idx:1432`, `Payment seq:243/idx:249`, `Session seq:388/idx:536`. **Nenhum gargalo comprovado no volume atual; nenhuma correção de performance aplicada.** Não foi feito teste de carga nem benchmark contra Production.
- **Checklist automatizado (PR #29):** `node scripts/launch-checklist.mjs` (ou `npm run checklist:launch`) com env fictício + servidor HTTP mock + banco sandbox somente leitura validou `VALIDADO` para banco/migrações/integridade (16 aplicadas, 0 pendentes, 1 revertida; 32 tabelas, 67 FKs, 0 não validadas), webhook, cron, health, e-mail e legal; `VAZAMENTOS=[]` (nenhum valor fictício ou connection string na saída). `--tests --build` validou vitest (452), typecheck, lint e build com exit 0; `--json` devolveu JSON válido. O script nunca imprime valores de variáveis e o modo `--online` não chama o cron com segredo real nem cria cobrança.
- Verificações com banco/sessão real (HTTP) não são executadas pelos testes unitários; quando necessárias, devem ser feitas manualmente seguindo a lista acima, sempre em banco de teste — nunca no banco de produção.
- **Monitoramento:** auditoria registrada em [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md) OP-19 (health mínimo, `AuditLog`, logs por prefixo; sem logger dedicado nem alertas automáticos). **Segurança GitHub e Neon:** ver OP-12, OP-13, OP-14 e OP-18 no mesmo documento e o consolidado em [`docs/RELATORIO-PROGRESSO-MISSAO2.md`](RELATORIO-PROGRESSO-MISSAO2.md).

## Indexação

`robots.txt` libera apenas `/` e as páginas legais; toda a área autenticada, onboarding, admin e fluxo de senha ficam bloqueados. Os layouts de `(app)` e `(auth)` e a página de onboarding também enviam `noindex`, como segunda barreira. `sitemap.xml` lista somente home e páginas legais, usando `APP_URL`.
