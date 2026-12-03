import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CaseRelationshipIntegrity1795925000000 implements MigrationInterface {
  async up(tx: QueryRunner): Promise<void> {
    await tx.query(`
      ALTER TABLE case_intake
        ADD CONSTRAINT uq_case_intake_id_case UNIQUE (id, case_id);
      ALTER TABLE case_incidence
        ADD CONSTRAINT fk_case_incidence_intake_case
        FOREIGN KEY (intake_id, case_id) REFERENCES case_intake(id, case_id)
        ON UPDATE RESTRICT ON DELETE RESTRICT;

      ALTER TABLE responsibility
        ADD CONSTRAINT uq_responsibility_id_case_scope UNIQUE (id, case_id, scope);
      ALTER TABLE reassignment_request
        ADD CONSTRAINT uq_reassignment_id_case_scope UNIQUE (id, case_id, scope),
        ADD CONSTRAINT uq_reassignment_id_expected UNIQUE (id, expected_responsibility_id),
        ADD CONSTRAINT fk_reassignment_expected_scope
          FOREIGN KEY (expected_responsibility_id, case_id, scope)
          REFERENCES responsibility(id, case_id, scope) ON UPDATE RESTRICT ON DELETE RESTRICT,
        ADD CONSTRAINT fk_reassignment_successor_scope
          FOREIGN KEY (successor_responsibility_id, case_id, scope)
          REFERENCES responsibility(id, case_id, scope) ON UPDATE RESTRICT ON DELETE RESTRICT,
        ADD CONSTRAINT fk_reassignment_predecessor_scope
          FOREIGN KEY (predecessor_id, case_id, scope)
          REFERENCES reassignment_request(id, case_id, scope) ON UPDATE RESTRICT ON DELETE RESTRICT;

      ALTER TABLE reassignment_stale_attempt ADD COLUMN case_id uuid, ADD COLUMN scope text;
      UPDATE reassignment_stale_attempt a SET case_id = r.case_id, scope = r.scope
        FROM reassignment_request r WHERE a.request_id = r.id;
      ALTER TABLE reassignment_stale_attempt
        ALTER COLUMN case_id SET NOT NULL,
        ALTER COLUMN scope SET NOT NULL,
        ADD CONSTRAINT fk_stale_attempt_request_scope
          FOREIGN KEY (request_id, case_id, scope)
          REFERENCES reassignment_request(id, case_id, scope) ON UPDATE RESTRICT ON DELETE RESTRICT,
        ADD CONSTRAINT fk_stale_attempt_request_expected
          FOREIGN KEY (request_id, expected_responsibility_id)
          REFERENCES reassignment_request(id, expected_responsibility_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        ADD CONSTRAINT fk_stale_attempt_observed_scope
          FOREIGN KEY (observed_responsibility_id, case_id, scope)
          REFERENCES responsibility(id, case_id, scope) ON UPDATE RESTRICT ON DELETE RESTRICT;
    `);
  }

  async down(tx: QueryRunner): Promise<void> {
    await tx.query(`
      ALTER TABLE reassignment_stale_attempt
        DROP CONSTRAINT fk_stale_attempt_observed_scope,
        DROP CONSTRAINT fk_stale_attempt_request_expected,
        DROP CONSTRAINT fk_stale_attempt_request_scope,
        DROP COLUMN scope,
        DROP COLUMN case_id;
      ALTER TABLE reassignment_request
        DROP CONSTRAINT fk_reassignment_predecessor_scope,
        DROP CONSTRAINT fk_reassignment_successor_scope,
        DROP CONSTRAINT fk_reassignment_expected_scope,
        DROP CONSTRAINT uq_reassignment_id_expected,
        DROP CONSTRAINT uq_reassignment_id_case_scope;
      ALTER TABLE responsibility DROP CONSTRAINT uq_responsibility_id_case_scope;
      ALTER TABLE case_incidence DROP CONSTRAINT fk_case_incidence_intake_case;
      ALTER TABLE case_intake DROP CONSTRAINT uq_case_intake_id_case;
    `);
  }
}
