import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExchangeLedger1795950000000 implements MigrationInterface {
  async up(tx: QueryRunner): Promise<void> {
    await tx.query(`
      CREATE TABLE exchange (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL REFERENCES case_record(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        subject_kind text NOT NULL CHECK (subject_kind IN ('document_version')),
        subject_id uuid NOT NULL,
        target_code text NOT NULL CHECK (target_code ~ '^[a-z0-9][a-z0-9_.:-]{0,79}$'),
        idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$'),
        payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
        registered_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX ix_exchange_case ON exchange(case_id, registered_at, id);

      CREATE TABLE exchange_attempt (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        exchange_id uuid NOT NULL REFERENCES exchange(id) ON DELETE RESTRICT,
        attempt_number integer NOT NULL CHECK (attempt_number >= 1),
        dispatched_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','confirmed','timeout','error')),
        completed_at timestamptz,
        confirmation_reference text CHECK (confirmation_reference ~ '^simulated:[0-9a-f]{64}$'),
        failure_classification text CHECK (failure_classification IN ('simulated_failure')),
        UNIQUE (exchange_id, attempt_number),
        CHECK ((outcome = 'pending') = (completed_at IS NULL)),
        CHECK (completed_at IS NULL OR completed_at >= started_at),
        CHECK ((outcome = 'confirmed') = (confirmation_reference IS NOT NULL)),
        CHECK ((outcome = 'error') = (failure_classification IS NOT NULL))
      );
      CREATE UNIQUE INDEX ux_exchange_attempt_pending ON exchange_attempt(exchange_id) WHERE outcome = 'pending';
      CREATE UNIQUE INDEX ux_exchange_attempt_confirmed ON exchange_attempt(exchange_id) WHERE outcome = 'confirmed';

      CREATE TABLE exchange_treatment (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        attempt_id uuid NOT NULL REFERENCES exchange_attempt(id) ON DELETE RESTRICT,
        decision text NOT NULL CHECK (decision IN ('retry_authorized','escalated')),
        note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 500),
        decided_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX ix_exchange_treatment_attempt ON exchange_treatment(attempt_id, decided_at, id);

      CREATE TABLE exchange_derivation (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL REFERENCES case_record(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        destination text NOT NULL CHECK (length(btrim(destination)) BETWEEN 1 AND 120),
        reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
        registered_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX ix_exchange_derivation_case ON exchange_derivation(case_id, registered_at, id);

      CREATE FUNCTION exchange_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $ledger$
      BEGIN
        RAISE EXCEPTION 'Exchange evidence is append-only.' USING ERRCODE = 'integrity_constraint_violation';
      END
      $ledger$;
      CREATE TRIGGER tr_exchange_append_only BEFORE UPDATE OR DELETE ON exchange
        FOR EACH ROW EXECUTE FUNCTION exchange_ledger_append_only();
      CREATE TRIGGER tr_exchange_treatment_append_only BEFORE UPDATE OR DELETE ON exchange_treatment
        FOR EACH ROW EXECUTE FUNCTION exchange_ledger_append_only();
      CREATE TRIGGER tr_exchange_derivation_append_only BEFORE UPDATE OR DELETE ON exchange_derivation
        FOR EACH ROW EXECUTE FUNCTION exchange_ledger_append_only();

      -- An attempt is written once as pending and completed once; nothing else changes.
      CREATE FUNCTION exchange_attempt_complete_once() RETURNS trigger LANGUAGE plpgsql AS $attempt$
      BEGIN
        IF TG_OP = 'DELETE' OR OLD.outcome <> 'pending' OR NEW.outcome = 'pending'
          OR ROW(NEW.id, NEW.exchange_id, NEW.attempt_number, NEW.dispatched_by, NEW.started_at)
             IS DISTINCT FROM ROW(OLD.id, OLD.exchange_id, OLD.attempt_number, OLD.dispatched_by, OLD.started_at)
        THEN
          RAISE EXCEPTION 'Exchange attempts are completed once and never rewritten.' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $attempt$;
      CREATE TRIGGER tr_exchange_attempt_complete_once BEFORE UPDATE OR DELETE ON exchange_attempt
        FOR EACH ROW EXECUTE FUNCTION exchange_attempt_complete_once();
    `);
  }

  async down(tx: QueryRunner): Promise<void> {
    await tx.query(`
      DO $exchange$
      BEGIN
        LOCK TABLE exchange, exchange_attempt, exchange_treatment, exchange_derivation IN ACCESS EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM exchange) OR EXISTS (SELECT 1 FROM exchange_derivation) THEN
          RAISE EXCEPTION 'Cannot revert while exchange history exists.';
        END IF;
        DROP TABLE exchange_treatment;
        DROP TABLE exchange_attempt;
        DROP TABLE exchange_derivation;
        DROP TABLE exchange;
        DROP FUNCTION exchange_attempt_complete_once();
        DROP FUNCTION exchange_ledger_append_only();
      END
      $exchange$;
    `);
  }
}
