import type { MigrationInterface, QueryRunner } from 'typeorm';

export class OperationalMaintenance1795910400000 implements MigrationInterface {
  async up(tx: QueryRunner): Promise<void> {
    await tx.query(`
      CREATE TABLE maintenance_intervention (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        opened_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
        scope text NOT NULL CHECK (length(btrim(scope)) BETWEEN 1 AND 120),
        opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        observed_mode text NOT NULL CHECK (observed_mode IN ('normal','degraded','maintenance','unknown')),
        closed_by uuid REFERENCES participant(id) ON DELETE RESTRICT,
        closed_at timestamptz,
        outcome text CHECK (outcome IN ('no_impact','partial','unverified')),
        CHECK (
          (closed_at IS NULL AND closed_by IS NULL AND outcome IS NULL)
          OR (closed_at >= opened_at AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND outcome IS NOT NULL)
        )
      );
      CREATE TABLE maintenance_verification (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        intervention_id uuid NOT NULL REFERENCES maintenance_intervention(id) ON DELETE RESTRICT,
        recorded_by uuid NOT NULL REFERENCES participant(id) ON DELETE RESTRICT,
        recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        foundation_visible boolean NOT NULL,
        audit_visible boolean NOT NULL
      );
      CREATE INDEX ix_maintenance_verification_timeline
        ON maintenance_verification(intervention_id, recorded_at DESC, id);
    `);
  }

  async down(tx: QueryRunner): Promise<void> {
    await tx.query(`
      DO $maintenance$
      BEGIN
        LOCK TABLE maintenance_intervention, maintenance_verification IN ACCESS EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM maintenance_intervention) OR EXISTS (SELECT 1 FROM maintenance_verification) THEN
          RAISE EXCEPTION 'Cannot revert while maintenance history exists.';
        END IF;
        DROP TABLE maintenance_verification;
        DROP TABLE maintenance_intervention;
      END
      $maintenance$;
    `);
  }
}
