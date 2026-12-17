# Implantação na Oracle Cloud Always Free — R$ 0 de infraestrutura

Guia completo para rodar o ManageOne numa VM gratuita da Oracle, com HTTPS, backup e verificação de saúde.

**O que é gratuito:** VM Arm (2 OCPU / 12 GB), 200 GB de disco, 10 TB/mês de tráfego, IP público, HTTPS (Let's Encrypt) e o PostgreSQL rodando dentro da VM.

**O que não é gratuito:** o domínio próprio (registro anual). Sem domínio, o guia também funciona com um subdomínio gratuito (DuckDNS), com custo **R$ 0**.

**O que você não ganha de graça:** e-mail transacional, backup gerenciado e restauração point-in-time. O guia resolve os dois primeiros; o terceiro não existe neste cenário.

---

## Antes de começar

- Conta Oracle Cloud (cartão exigido no cadastro, sem cobrança dentro dos limites).
- Escolha a região **São Paulo** (ou Vinhedo) — latência baixa para o Brasil.
- Um domínio próprio apontando para a VM — ou, se não tiver, um subdomínio no [DuckDNS](https://www.duckdns.org) / [afraid.org](https://freedns.afraid.org).

> **Atenção:** a Oracle reduziu o Always Free Arm de 4/24 para **2 OCPU / 12 GB** em junho de 2026. Guias antigos mentem. 2/12 é suficiente para o ManageOne.

---

## 1. Criar a VM

No console da Oracle: **Compute → Instances → Create instance**.

| Campo | Valor |
|---|---|
| Image | Ubuntu 24.04 |
| Shape | `VM.Standard.A1.Flex` |
| OCPUs | 2 |
| Memory | 12 GB |
| Boot volume | 100 GB (cabe nos 200 GB gratuitos) |
| Public IP | atribuir |

Se aparecer **"out of host capacity"**, tente outra availability domain ou tente de novo mais tarde — é falta de capacidade gratuita, não erro seu.

Depois de criar, anote o **IP público** e conecte:

```bash
ssh -i ~/.ssh/sua-chave.key ubuntu@IP_PUBLICO
```

## 2. Abrir as portas (dois lugares)

Este é o passo que mais trava gente. Na Oracle existem **duas camadas** de firewall e as duas precisam liberar.

**a) Security List na console** — VCN → Security Lists → Default → Add Ingress Rules:

- TCP 80, origem `0.0.0.0/0`
- TCP 443, origem `0.0.0.0/0`

**b) iptables dentro da VM.** As imagens Ubuntu da Oracle vêm com regras que rejeitam quase tudo:

```bash
sudo apt-get update && sudo apt-get install -y iptables-persistent
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

**Nunca abra a porta 5432.** O PostgreSQL fica apenas em `127.0.0.1`.

## 3. Domínio

### Com domínio próprio (recomendado)

No painel do registrador, crie os apontamentos:

| Tipo | Nome | Valor | TTL |
|---|---|---|---|
| A | `@` | IP público da VM | 300 |
| A | `www` | IP público da VM | 300 |

Se usar Cloudflare, deixe os registros como **DNS only** (nuvem cinza) — o proxy laranja quebra o desafio do Let's Encrypt.

Confira a propagação antes de pedir o certificado:

```bash
nslookup SEU-DOMINIO.com.br
```

O nome precisa apontar para o IP da VM. Levar de minutos a algumas horas.

### Com subdomínio gratuito (alternativa)

No DuckDNS: crie o subdomínio e copie o token. Atualize o IP com cron:

```bash
mkdir -p ~/duckdns && cd ~/duckdns
echo 'echo url="https://www.duckdns.org/update?domains=SEU-SUBDOMINIO&token=SEU_TOKEN&ip=" | curl -k -o ~/duckdns/duck.log -K -' > duck.sh
chmod 700 duck.sh && ./duck.sh
(crontab -l 2>/dev/null; echo "*/5 * * * * ~/duckdns/duck.sh >/dev/null 2>&1") | crontab -
```

O token é uma credencial: não cole em repositório nem em chat.

## 4. Instalar o necessário

```bash
# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# PostgreSQL, Nginx, Certbot
sudo apt-get install -y postgresql nginx certbot python3-certbot-nginx

node -v          # precisa ser >= 20.9
psql --version   # 16.x no Ubuntu 24.04
```

## 5. Criar o banco

```bash
sudo -u postgres psql -c "CREATE USER manageone WITH PASSWORD 'TROQUE_ESTA_SENHA' CREATEDB;"
sudo -u postgres createdb -O manageone manageone
```

Confirme que o Postgres escuta só local:

```bash
sudo ss -ltnp | grep 5432   # deve mostrar 127.0.0.1:5432
```

## 6. Colocar o código no servidor

```bash
sudo adduser --system --group --home /opt/manageone manageone
sudo mkdir -p /opt/manageone && sudo chown manageone:manageone /opt/manageone

# Opção A: repositório no GitHub
sudo -u manageone git clone https://github.com/SEU_USUARIO/manageone.git /opt/manageone

# Opção B: enviar da sua máquina
# scp -r ./pasta-do-projeto/* ubuntu@IP:/tmp/app && sudo mv /tmp/app/* /opt/manageone/
```

Crie o `.env` a partir do modelo:

```bash
sudo -u manageone cp /opt/manageone/deploy/env.production.example /opt/manageone/.env
sudo -u manageone nano /opt/manageone/.env
sudo chmod 600 /opt/manageone/.env
sudo chown manageone:manageone /opt/manageone/.env
```

Preencha no mínimo `DATABASE_URL` e `APP_URL` (a URL com `https://`). Deixe `SMTP_*` e `AI_*` vazios para o cenário 100% gratuito.

Instale, migre e compile:

```bash
cd /opt/manageone
sudo -u manageone npm ci
sudo -u manageone npm run db:generate
sudo -u manageone npm run db:deploy
sudo -u manageone npm run build
```

## 7. Serviço systemd

```bash
sudo cp deploy/manageone.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now manageone
sudo systemctl status manageone --no-pager
```

Teste local antes de expor:

```bash
curl -I http://127.0.0.1:3000/login   # espera 200
```

## 8. Nginx e HTTPS

```bash
sudo cp deploy/nginx-manageone.conf /etc/nginx/sites-available/manageone
sudo nano /etc/nginx/sites-available/manageone   # troque SEU-DOMINIO.com.br pelo domínio real
sudo ln -sf /etc/nginx/sites-available/manageone /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

Emita o certificado (troque pelo seu domínio; inclua o `www` se usá-lo):

```bash
sudo certbot --nginx -d SEU-DOMINIO.com.br -d www.SEU-DOMINIO.com.br
```

O certbot já configura o bloco 443 e a renovação. Teste:

```bash
curl -I https://SEU-DOMINIO.com.br/login   # espera 200
sudo certbot renew --dry-run
```

## 9. Primeiro administrador global

```bash
cd /opt/manageone
sudo -u manageone env ADMIN_NAME="Seu Nome" ADMIN_EMAIL="voce@exemplo.com" \
  ADMIN_PASSWORD="SenhaForte123" npm run admin:create
```

Depois de entrar, **apague `ADMIN_PASSWORD` do `.env`** — ele só é usado por esse script.

## 10. Backup (e o teste que importa)

```bash
sudo mkdir -p /opt/manageone/scripts /var/backups/manageone
sudo install -m 750 -o manageone -g manageone deploy/backup-manageone.sh /opt/manageone/scripts/
sudo install -m 750 -o manageone -g manageone deploy/restore-test.sh /opt/manageone/scripts/
```

Defina `BACKUP_PASSPHRASE` no `.env` (senha longa) e, se quiser cópia fora da VM, `RCLONE_REMOTE` apontando para um bucket gratuito (R2, B2, Object Storage da Oracle). Os dois scripts leem essas variáveis do `.env` — o cron não carrega o arquivo sozinho.

Agende:

```bash
sudo -u manageone crontab -e
```

```cron
15 3 * * * /opt/manageone/scripts/backup-manageone.sh >> /var/log/manageone-backup.log 2>&1
30 3 * * 1 /opt/manageone/scripts/restore-test.sh   >> /var/log/manageone-restore.log 2>&1
```

O segundo cron é o que prova que o backup volta. **Rode o teste uma vez agora**, não espere o pior acontecer — como o mesmo usuário do app, para ele conseguir ler o `.env` (o papel `manageone` precisa de `CREATEDB`, já concedido no passo 5, para criar e apagar o banco temporário):

```bash
sudo -u manageone /opt/manageone/scripts/restore-test.sh
```

Ele cria um banco temporário, restaura o backup mais recente e apaga o banco no fim. O banco de produção não é tocado.

## 11. Sem e-mail: como o cliente recupera a senha

Com `SMTP_*` vazio, a recuperação por e-mail fica desligada — e o app avisa isso, sem simular envio.

O caminho é o painel global:

1. Entre em `/admin` com o administrador global.
2. Abra **Empresas → a empresa do cliente**.
3. No card **Redefinição de senha**, escolha o usuário e clique em **Gerar link de redefinição**.
4. Copie o link e envie ao titular por WhatsApp ou telefone.

O link vale **24 horas**, funciona **uma vez**, invalida pedidos anteriores e o token nunca é gravado em log nem na auditoria. O usuário define a nova senha sozinho — você nunca vê a senha dele.

Isso resolve inclusive o caso do **proprietário** que esqueceu a senha, que nenhuma tela da empresa consegue destravar.

## 12. Verificação final

| Teste | Comando / ação | Esperado |
|---|---|---|
| App responde | `curl -I https://SEU-DOMINIO.com.br/login` | 200 |
| HTTPS válido | abrir no navegador | cadeado, sem aviso |
| Renovação TLS | `sudo certbot renew --dry-run` | sucesso |
| Serviço reinicia | `sudo reboot` e aguardar | site volta sozinho |
| Banco só local | `sudo ss -ltnp \| grep 5432` | 127.0.0.1 |
| Backup roda | `sudo -u manageone /opt/manageone/scripts/backup-manageone.sh` | arquivo em `/var/backups/manageone/daily` |
| Backup restaura | `sudo -u manageone /opt/manageone/scripts/restore-test.sh` | "backup restaura corretamente" |
| Logs | `journalctl -u manageone -n 50` | sem erro repetido |
| Reinício limpo | `sudo systemctl restart manageone` | volta em < 10 s |

## 13. Atualizar

```bash
cd /opt/manageone
sudo -u manageone ./deploy/update.sh
```

O script puxa o código, instala dependências, aplica migrações, compila, reinicia e só termina com sucesso se a aplicação responder.

---

## Limites honestos deste cenário

| Limite | Consequência | Como conviver |
|---|---|---|
| **Recolhimento de VM ociosa** | A Oracle pode retomar a instância se, em 7 dias, CPU, rede e memória ficarem abaixo de 20% (p95) | Com clientes reais isso não acontece; se acontecer, monitore e mantenha uso. Alternativa: subir para Pay As You Go (recursos Always Free continuam isentos, mas é irreversível) |
| **Sem PITR** | Perda máxima = tempo entre backups (24 h) | Rode backup mais vezes se o volume justificar |
| **Sem e-mail** | Recuperação por e-mail desligada | Use o link manual em `/admin` |
| **Você é o sysadmin** | Atualizações, TLS, disco, restore | `unattended-upgrades` + os crons acima |
| **Capacidade Arm pode faltar** | Não consegue criar a VM na hora | Tentar outra availability domain ou aguardar |
| **Uma conta por pessoa** | Criar contas múltiplas viola os termos | Use uma só |

## Arquivos deste diretório

| Arquivo | Para que serve |
|---|---|
| `manageone.service` | Serviço systemd com endurecimento |
| `nginx-manageone.conf` | Proxy reverso e cabeçalhos |
| `env.production.example` | Modelo de `.env` de produção |
| `backup-manageone.sh` | Dump + verificação + criptografia + retenção |
| `restore-test.sh` | Prova que o backup restaura |
| `update.sh` | Atualização com verificação de saúde |
