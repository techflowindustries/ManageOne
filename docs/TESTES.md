# Testes e verificação

## Automatizados

```bash
npm test          # Vitest, 7 arquivos / 64 testes
npm run typecheck # tsc --noEmit
npm run build     # build de produção
```

| Arquivo | O que cobre |
| --- | --- |
| `tests/format.test.ts` | `parseCents` (pt-BR e ponto decimal), `parseQuantity`, moeda BRL, conversão UTC ↔ America/Sao_Paulo, agrupamento de mês no fuso local, iniciais, truncamento, numeração |
| `tests/password.test.ts` | hash scrypt (parâmetros, salt aleatório), verificação correta/incorreta, hash malformado sem exceção |
| `tests/permissions.test.ts` | proprietário/administrador/funcionário, módulo desligado bloqueando inclusive o dono, liberação individual, `safeNextPath` contra redirecionamento aberto, gestão de equipe (ninguém altera o proprietário ou o próprio acesso, administrador não gerencia administrador, só o proprietário cria administradores) |
| `tests/validation.test.ts` | cadastro (e-mail normalizado, confirmação, força da senha), cliente, agendamento (data/hora), orçamento com ao menos um item, movimentação com motivo, ordem, equipe sem papel `PROPRIETARIO`, `toFieldErrors` |
| `tests/csv.test.ts` | aspas duplicadas, separador e quebra de linha dentro do campo, neutralização de fórmulas (`=`, `+`, `-`, `@`), dinheiro e data/hora |
| `tests/report-range.test.ts` | presets mês/30/90/ano com datas determinísticas e fallback para mês atual |
| `tests/ai-limit.test.ts` | saldo mensal, bloqueio ao atingir o limite, consumo acima do limite, limite zero, valores inválidos |

Os testes não usam banco nem rede: cobrem regras puras extraídas para `src/lib/permissions.ts`, `src/lib/csv.ts`, `src/lib/report-range.ts` e `src/lib/ai-limit.ts`.

## Verificação manual recomendada

1. **Site público**: home, preços, FAQ, páginas legais (avisos de dados pendentes).
2. **Cadastro**: criar empresa → onboarding → assinatura em `AGUARDANDO_PAGAMENTO` → acesso aos módulos bloqueado.
3. **Pix**: copiar o código, conferir valor e recebedor; sem a imagem original, confirmar que aparece o aviso.
4. **Admin global**: entrar com a conta criada por `admin:create`, aprovar o pagamento em `/admin/empresas/[id]` e confirmar que a empresa passa a acessar os módulos e recebe notificação.
5. **Módulos**: criar serviço → agendar → concluir; criar orçamento com itens e aprovar; criar produto e dar entrada/saída até cruzar o mínimo; abrir ordem e atribuir a um funcionário; gerar lembrete; exportar CSV.
6. **Equipe**: criar funcionário com módulos limitados, entrar com ele e confirmar que só vê o liberado; desativar e confirmar que a sessão cai.
7. **Segurança**: trocar senha encerra outras sessões; URLs de outra empresa não são acessíveis; tentar acessar `/admin` sem `isPlatformAdmin` redireciona. Com um administrador logado, envie `membershipId` do proprietário para `resetMemberPasswordAction` e confirme que o servidor recusa.
8. **IA**: sem chave, a página mostra “IA não ativada”; com chave, a resposta cita apenas dados do snapshot e o consumo aparece na barra mensal.

## Último resultado registrado

- `npm test`: 7 arquivos, 64 testes aprovados.
- `npx tsc --noEmit`: sem erros.
- `npm run build` (produção): compilação concluída, 39 rotas geradas, incluindo `robots.txt` e `sitemap.xml`.
- Verificação por HTTP no build de produção (`next start`):
  - `/`, `/login`, `/termos`, `/robots.txt`, `/sitemap.xml` → 200;
  - endereço inexistente → 404 com a página própria “Página não encontrada”;
  - `/painel`, `/ia`, `/relatorios` sem sessão → redirecionam para `/login`;
  - `/admin` sem sessão → `/login` (com sessão de admin: 200).
- Verificação de autorização com sessões reais no banco:
  - proprietário: 16 rotas de módulos e conta → 200;
  - funcionário: `/estoque` 200, `/orcamentos` e `/equipe` → redirecionam com aviso de permissão;
  - empresa com assinatura pendente: `/painel` e `/agenda` → `/assinatura`;
  - `/ia` renderiza “IA não ativada”; `/assinatura` traz o código Pix e o aviso do QR ausente.
- Exportação CSV (`/relatorios/exportar?tipo=agendamentos&periodo=90`) no build de produção: 200, `text/csv` com BOM, cabeçalho e valores monetários em vírgula.

> Verificação final com o build de produção em `next start`: `/painel`, `/agenda`, `/estoque`, `/equipe`, `/assinatura`, `/ia`, `/relatorios` e `/clientes` responderam 200 com sessão de proprietário, e `/painel` enviou `noindex`. As sessões temporárias usadas nesses testes foram apagadas do banco.


## Indexação

`robots.txt` libera apenas `/` e as páginas legais; toda a área autenticada, onboarding, admin e fluxo de senha ficam bloqueados. Os layouts de `(app)` e `(auth)` e a página de onboarding também enviam `noindex`, como segunda barreira. `sitemap.xml` lista somente home e páginas legais, usando `APP_URL`.

