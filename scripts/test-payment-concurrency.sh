#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
PSQL_DATABASE_URL="${DATABASE_URL%%\?*}"
SCHEMA="payment_concurrency_test"

cleanup() {
  psql "$PSQL_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP SCHEMA IF EXISTS $SCHEMA CASCADE" >/dev/null
}
trap cleanup EXIT

psql "$PSQL_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA IF EXISTS payment_concurrency_test CASCADE;
CREATE SCHEMA payment_concurrency_test;
CREATE TABLE payment_concurrency_test.subscription (
  id text PRIMARY KEY,
  current_period_end timestamptz NOT NULL
);
CREATE TABLE payment_concurrency_test.payment (
  id text PRIMARY KEY,
  subscription_id text NOT NULL REFERENCES payment_concurrency_test.subscription(id),
  status text NOT NULL
);
INSERT INTO payment_concurrency_test.subscription VALUES ('sub-test', '2030-01-01T00:00:00Z');
INSERT INTO payment_concurrency_test.payment VALUES
  ('payment-a', 'sub-test', 'PENDENTE'),
  ('payment-b', 'sub-test', 'PENDENTE');
SQL

# Duas sessões concorrentes reproduzem o trecho crítico de activatePayment:
# cada uma bloqueia a assinatura, confirma seu próprio pagamento e avança
# o período. A segunda precisa ler o vencimento já atualizado pela primeira.
(
  psql "$PSQL_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT id FROM payment_concurrency_test.subscription WHERE id = 'sub-test' FOR UPDATE;
SELECT pg_sleep(1);
UPDATE payment_concurrency_test.payment
SET status = 'CONFIRMADO'
WHERE id = 'payment-a' AND status = 'PENDENTE';
UPDATE payment_concurrency_test.subscription
SET current_period_end = current_period_end + interval '1 month'
WHERE id = 'sub-test';
COMMIT;
SQL
) &
pid_a=$!

sleep 0.1

(
  psql "$PSQL_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT id FROM payment_concurrency_test.subscription WHERE id = 'sub-test' FOR UPDATE;
UPDATE payment_concurrency_test.payment
SET status = 'CONFIRMADO'
WHERE id = 'payment-b' AND status = 'PENDENTE';
UPDATE payment_concurrency_test.subscription
SET current_period_end = current_period_end + interval '1 month'
WHERE id = 'sub-test';
COMMIT;
SQL
) &
pid_b=$!

wait "$pid_a"
wait "$pid_b"

psql "$PSQL_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $check$
DECLARE
  confirmed_count integer;
  period_end timestamptz;
BEGIN
  SELECT count(*) INTO confirmed_count
  FROM payment_concurrency_test.payment
  WHERE status = 'CONFIRMADO';

  SELECT current_period_end INTO period_end
  FROM payment_concurrency_test.subscription
  WHERE id = 'sub-test';

  IF confirmed_count <> 2 THEN
    RAISE EXCEPTION 'Expected 2 confirmed distinct payments, got %', confirmed_count;
  END IF;

  IF period_end <> '2030-03-01T00:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'Expected two monthly extensions to 2030-03-01, got %', period_end;
  END IF;
END $check$;
SQL

echo "PASS: two concurrent distinct payments were confirmed and extended the period twice."
