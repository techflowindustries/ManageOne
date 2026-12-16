# Backup e recuperação — ManageOne

Plano gratuito de backup lógico e restauração para o banco PostgreSQL do
ManageOne no Neon, sem contratar nenhum serviço pago. Estado de referência:
**16/12/2026** (teste técnico de restauração em branch descartável registrado
na §7).

> **Regra de segurança:** nunca colar connection string, senha ou chave de
> criptografia em arquivos do repositório, issues, prints ou chat. Os comandos
> abaixo leem `DATABASE_URL` de variável de ambiente/cofre e não devem ser
> executados com a URL na linha de comando. Dumps contêm dados pessoais:
> guardar cifrados e com acesso restrito (LGPD).

## 1. Estado atual do Neon (consulta somente leitura em 15/12/2026)

| Projeto Neon | ID | Branch principal | Versão | Tamanho | Migrações |
| --- | --- | --- | --- | --- | --- |
| `manageone` (Production) | `patient-dew-33597699` | `main` | PostgreSQL 18.7 | 10 MB | 16 aplicadas, 0 pendentes |
| `manageone-sandbox` | `green-cloud-51888815` | `production` | PostgreSQL 18 | 11 MB | 16 aplicadas (+ 1 registro antigo com `rolled_back_at`) |
| `ManageOne` (vazio) | `noisy-firefly-16347669` | `production` | — | sem tabelas | — |

- `history_retention_seconds = 21600` (**6 horas**) nos dois projetos em uso: a
  janela de Point-in-Time Recovery (PITR) nativa do Neon é curta.
- **Branches pontuais existentes:** `backup-prod-20261215`
  (`br-billowing-breeze-b6uogjol`) no projeto de Production e
  `backup-sandbox-20261215` (`br-plain-pond-b6zr1zve`) no sandbox. Elas
  preservam o estado de 15/12/2026 enquanto existirem, mas não substituem um
  dump guardado fora do Neon.
- **Não há** rotina automática de dump para fora do Neon.
- `allowed_ips` está vazio e `block_public_connections = false` nos dois
  projetos (ver OP-14 em [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md)).
- **Auditoria somente leitura em 16/12/2026 (sessão `TRANSACTION READ ONLY`,
  nada alterado):** Production com 10,13 MB, PostgreSQL 18.7, 16 migrações ok,
  32 tabelas, 67 FKs (0 não validadas), 114 índices (0 inválidos, 0 grupos
  duplicados), 0 RLS, 1 conexão, `max_connections=112`, papel atual
  `rolsuper=false`/`rolcreatedb=true`/`rolcreaterole=true`/`rolbypassrls=true`;
  sandbox com 10,84 MB, 17 registros em `_prisma_migrations` (16 ok + 1
  `rolled_back`), 32 tabelas, 67 FKs, 114 índices, `max_connections=901`.
  Em ambos: **33 FKs sem índice de cobertura** e índices não-únicos com
  `idx_scan=0` (43 em Production, 34 no sandbox); `current_setting('ssl')`
  reportou `"off"` na sessão do `pg` (observação a confirmar com
  `sslmode=verify-full`). Esses pontos são higiene de performance/segurança e
  não impedem o backup; as branches principais estão com `protected=false`.

## 2. Objetivo (RPO/RTO) — plano gratuito

| Item | Meta sugerida | Como atingir |
| --- | --- | --- |
| **RPO** (perda máxima de dados) | até 24 horas | dump lógico **diário** cifrado guardado fora do Neon; a janela de 6 horas do PITR do Neon cobre falhas recentes |
| **RTO** (tempo de retorno) | cerca de 1–2 horas | restaurar o dump em uma branch/projeto novo, apontar `DATABASE_URL` e validar; o banco atual tem ~10–11 MB |
| Retenção | 7 dumps diários + 8–12 semanais + 12 mensais | rotação manual ou script local na máquina da responsável |

**Decisões humanas:** frequência final (diária ou semanal), local de guarda e
se, no futuro, vale contratar retenção maior no Neon. Nada foi contratado nesta
missão.

## 3. Pré-requisitos (gratuitos)

- `pg_dump` e `pg_restore` da versão **18** (compatível com o PostgreSQL 18 do
  Neon; o cliente precisa ser igual ou mais novo que o servidor).
- Um programa de criptografia: **7-Zip** (AES-256 com cabeçalhos cifrados) ou
  **age**/**gpg** com chave privada guardada em local separado.
- Dois locais de guarda: por exemplo unidade/disco externo + pasta privada em
  nuvem que a responsável já utilize. **Nunca** no repositório Git, em bucket
  público ou em pasta compartilhada sem controle de acesso.
- `DATABASE_URL` direta (sem `-pooler`) obtida do painel do Neon apenas no
  momento do dump, na sessão do terminal. Não copiar para arquivos do repo.

## 4. Como gerar o dump diário

No PowerShell, com `DATABASE_URL` definida **somente** na janela atual do
terminal (a partir do cofre/gerenciador de senhas):

```powershell
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
pg_dump --format=custom --no-owner --no-privileges --file="manageone-prod-$ts.dump" $env:DATABASE_URL
```

- Para o sandbox, repetir usando a URL do projeto `manageone-sandbox` e o
  prefixo `manageone-sandbox-...`.
- `--no-owner --no-privileges` evita conflitos de papéis na restauração.
- Se o `pg_dump` falhar, tratar como backup **não** realizado e não apagar o
  último backup bom.
- Executar também **antes de qualquer migração de risco** (novo branch de
  backup no Neon + dump local).

### Cifrar e apagar o dump em texto claro

Com 7-Zip (solicita a senha de forma interativa; não digitá-la na linha de
comando para não ficar no histórico):

```powershell
7z a -t7z -mhe=on "manageone-prod-$ts.7z" "manageone-prod-$ts.dump"
Remove-Item "manageone-prod-$ts.dump"
Get-FileHash "manageone-prod-$ts.7z" -Algorithm SHA256 | Out-File "manageone-prod-$ts.sha256"
```

Com age (chave pública em `age1...`; a chave privada fica em outro local):

```powershell
age -r age1... -o "manageone-prod-$ts.dump.age" "manageone-prod-$ts.dump"
Remove-Item "manageone-prod-$ts.dump"
```

Guardar a **senha/chave de decifragem em cofre separado** dos arquivos; sem ela
o backup é inútil em uma emergência. Registrar data, tamanho e hash em um
diário privado (não no Git).

## 5. Onde guardar

- **Cópia 1:** unidade externa/disco local da responsável.
- **Cópia 2:** pasta privada em nuvem (provedor de arquivos já contratado ou
  plano gratuito, com 2FA na conta).
- Nomear com data e ambiente (`manageone-prod-AAAAMMDD-HHMMSS.7z`); nunca
  misturar Production e sandbox no mesmo arquivo.
- Verificar periodicamente que as cópias recentes existem e têm tamanho
  plausível (o banco atual produz dumps pequenos, mas não zero bytes).
- **Não** colocar dumps em `docs/`, `public/` ou qualquer pasta do repositório.

## 6. Como restaurar (teste trimestral obrigatório)

> **Nunca restaurar sobre a branch de Production.** Sempre em uma branch/projeto
> descartável.

1. Criar um destino de teste: uma branch temporária em um projeto Neon de
   não-produção (ou um projeto Neon novo gratuito) com PostgreSQL 18, ou uma
   instância local PostgreSQL 18. Anotar a URL de restauração **de teste**.
2. Decifrar o arquivo em pasta temporária (o 7-Zip solicita a senha):

   ```powershell
   7z x "manageone-prod-AAAAMMDD-HHMMSS.7z" -o"$env:TEMP\restore-manageone"
   ```

3. Restaurar na URL de teste (nunca na de Production), em uma janela de
   terminal isolada:

   ```powershell
   $env:RESTORE_URL = "postgresql://..."   # URL do destino descartável; não salvar no repo
   pg_restore --no-owner --no-privileges --dbname="$env:RESTORE_URL" "$env:TEMP\restore-manageone\manageone-prod-AAAAMMDD-HHMMSS.dump"
   ```

4. Validar no destino de teste:
   - `npx prisma migrate status` (apontando o `DATABASE_URL` da janela para a
     URL de teste) sem pendências;
   - 32 tabelas públicas, 0 constraints não validadas;
   - contagens coerentes com o momento do dump (por exemplo `Company`, `User`,
     `Subscription`, `Payment`, `AuditLog`) — **não** rodar isso contra
     Production;
   - `SELECT 1` e uma leitura simples por tabela.
5. Apagar a branch/projeto de teste e os arquivos decifrados temporários.
6. Anotar data, resultado e responsável no diário privado de backup.

Realizar o teste **a cada 3 meses** ou após mudança de versão do PostgreSQL /
do schema. O teste de restauração é o que comprova que o backup funciona.

## 7. Teste técnico executado em 16/12/2026 (branch descartável, dados fictícios)

A rotina foi comprovada ponta a ponta **sem tocar em Production** e sem
`pg_dump` (ausente na máquina usada): exportação lógica em JSON das tabelas
públicas do Neon sandbox (`green-cloud-51888815`, branch `production` — apenas
dados de teste/fixtures), cifragem, restauração em uma **branch descartável**
(`restore-test-20261216`) do mesmo projeto, criada a partir do sandbox,
zerada (`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`) e migrada com
`prisma migrate deploy`, e validação de integridade. A branch descartável e o
dump temporário foram removidos ao final.

| Etapa | Resultado |
| --- | --- |
| Exportação lógica (somente leitura) | 31 tabelas da aplicação, 336 linhas, 67 FKs, 114 índices, 0 constraints não validadas |
| Dump | JSON 128.437 B → gzip 29.329 B → arquivo cifrado 29.378 B |
| Criptografia | AES-256-GCM com chave derivada por scrypt (senha aleatória só em memória, nunca gravada/imprimida) + SHA-256 do arquivo (`46c86fa8…09924`); adulteração de 1 byte rejeitada e senha errada rejeitada |
| Destino descartável | 16 migrações aplicadas (`_prisma_migrations = 16`), 32 tabelas públicas (31 da aplicação + `_prisma_migrations`) |
| Restauração | 336 linhas inseridas em ordem topológica de FKs, em transação; contagem e hash canônico (`row_to_json` ordenado) idênticos aos da origem nas 31 tabelas |
| Integridade referencial | 67 FKs verificadas: **0 linhas órfãs**; 0 constraints não validadas; 114 índices |
| Tempos medidos (ambiente de teste) | branch 2,0 s; exportação 1,0 s; cifragem 0,1 s; migrações 4,2 s; decifragem 0,1 s; restauração 0,8 s; validação 1,7 s; **restauração total (decifrar → validar) 2,5 s**; ciclo completo 16,2 s |
| Limpeza | branch descartável removida; branches do sandbox restauradas ao estado anterior (`production` e `backup-sandbox-20261215`); arquivos temporários apagados |

Observações:

- O tempo acima é o **RTO técnico medido para o volume atual** (~tenants de
  teste); o RTO real inclui decisão humana, criação de destino, apontar
  `DATABASE_URL` e validar a aplicação (meta de 1–2 h continua adequada).
- O **RPO** segue dependente da frequência do dump guardado fora do Neon: o
  PITR nativo cobre só 6 horas.
- `pg_dump`/`pg_restore` da versão 18 continuam sendo o caminho recomendado
  quando disponíveis (seções 4–6). A exportação lógica via Node/`pg` foi usada
  como alternativa para este teste; ela não substitui o dump binário para
  operação diária sem um script próprio versionado.
- Os scripts da VPS (`deploy/backup-manageone.sh` e `deploy/restore-test.sh`)
  foram revisados e corrigidos em separado (PR #26): log sem credencial,
  `read_env` tolerante a chave opcional ausente, retenção funcionando com
  arquivos `.dump.enc` e limpeza do banco de teste em caso de falha.
- O `openssl enc -aes-256-cbc` dos scripts da VPS não é AEAD (sem tag de
  autenticação); recomenda-se migrar para `age`/`gpg` ou conferir o SHA-256
  após decifrar. O teste acima usou AES-256-GCM (autenticado).
- **O que ainda depende de armazenamento externo/decisão humana:** executar o
  dump periódico de Production, cifrá-lo e guardá-lo em dois locais privados
  fora do Neon/repositório, manter a senha em cofre separado e repetir o teste
  de restauração trimestralmente (OP-13).

## 8. Recuperação real (incidente)

1. **Falha recente (até 6 horas):** usar o PITR/branch do Neon a partir do
   painel, criando uma branch no ponto anterior ao incidente; nunca apagar a
   branch atual antes de validar a cópia.
2. **Falha além de 6 horas:** restaurar o dump mais recente em uma branch ou
   projeto novo, seguindo a seção 6 (sem apagar a branch de Production).
3. **Trocar o ambiente somente com autorização da responsável:** atualizar
   `DATABASE_URL` no escopo Production da Vercel (valor nunca em chat/Git),
   publicar novo deployment e validar `/api/health`, `npx prisma migrate status`
   e as telas principais.
4. Manter a branch antiga intacta até a estabilização; registrar o incidente.
5. **Proibido em Production:** `prisma migrate reset`, `prisma db push
   --force-reset`, `DROP DATABASE`, exclusão de branches de backup sem cópia
   verificada e exclusão de dados de clientes.

## 9. Checklist rápida

- [ ] Fazer dump diário de Production (e do sandbox quando houver mudança relevante).
- [ ] Cifrar e apagar o arquivo em texto claro.
- [ ] Guardar em dois locais privados, fora do repositório.
- [ ] Guardar a senha/chave em cofre separado.
- [ ] Testar restauração a cada 3 meses em ambiente descartável.
- [ ] Manter as branches `backup-prod-20261215` e `backup-sandbox-20261215` até existir dump verificado.
- [ ] Revisar se o PITR de 6h do Neon é suficiente; ampliar retenção é decisão humana (pode ter custo).

## 10. Relacionados

- [`docs/PENDENCIAS-OPERACIONAIS.md`](PENDENCIAS-OPERACIONAIS.md) — OP-13 (backup), OP-14 (rede) e OP-15 (fixtures preservadas)
- [`docs/IMPLANTACAO.md`](IMPLANTACAO.md) §7 — backup e operação em instalação própria
- [`docs/PREVIEW.md`](PREVIEW.md) — banco de sandbox isolado
