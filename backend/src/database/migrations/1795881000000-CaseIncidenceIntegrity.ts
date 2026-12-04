import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CaseIncidenceIntegrity1795881000000 implements MigrationInterface {
  async up(tx: QueryRunner): Promise<void> {
    await tx.query(`
      ALTER TABLE case_intake
        ADD CONSTRAINT uq_case_intake_id_case UNIQUE (id, case_id);
      ALTER TABLE case_incidence
        ADD CONSTRAINT fk_case_incidence_intake_case
        FOREIGN KEY (intake_id, case_id) REFERENCES case_intake(id, case_id)
        ON UPDATE RESTRICT ON DELETE RESTRICT;
    `);
  }

  async down(tx: QueryRunner): Promise<void> {
    await tx.query(`
      ALTER TABLE case_incidence DROP CONSTRAINT fk_case_incidence_intake_case;
      ALTER TABLE case_intake DROP CONSTRAINT uq_case_intake_id_case;
    `);
  }
}
