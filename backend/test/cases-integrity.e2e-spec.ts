import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';

describe('Case relationship constraints (PostgreSQL)', () => {
  let module: TestingModule;
  let db: DataSource;
  const actor = randomUUID();
  const left = randomUUID();
  const right = randomUUID();
  const intake = randomUUID();
  const expected = randomUUID();
  const otherCase = randomUUID();
  const otherScope = randomUUID();

  beforeAll(async () => {
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    db = module.get(DataSource);
    await db.query(
      "INSERT INTO participant(id,display_name) VALUES ($1,'Integrity fixture')",
      [actor],
    );
    await db.query('INSERT INTO case_record(id) VALUES ($1),($2)', [
      left,
      right,
    ]);
    await db.query(
      `INSERT INTO case_intake(id,status,space_code,original_reference,case_id,source_kind,source_key)
       VALUES ($1,'confirmed','test-space','EXACT-1',$2,'test_fixture','integrity')`,
      [intake, left],
    );
    await db.query(
      `INSERT INTO responsibility(id,case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,$4,'analyst',$6,clock_timestamp(),'test_fixture','integrity'),
              ($2,$5,'analyst',$6,clock_timestamp(),'test_fixture','integrity'),
              ($3,$4,'vocal',$6,clock_timestamp(),'test_fixture','integrity')`,
      [expected, otherCase, otherScope, left, right, actor],
    );
  }, 30_000);

  afterAll(async () => {
    await module?.close();
  });

  it('models every case relationship constraint without unpaired drops', async () => {
    const names = [
      'uq_case_intake_id_case',
      'uq_responsibility_id_case_scope',
      'uq_reassignment_id_case_scope',
      'uq_reassignment_id_expected',
      'fk_case_incidence_intake_case',
      'fk_reassignment_expected_scope',
      'fk_reassignment_successor_scope',
      'fk_reassignment_predecessor_scope',
      'fk_stale_attempt_request_scope',
      'fk_stale_attempt_request_expected',
      'fk_stale_attempt_observed_scope',
    ];
    const metadata = db.entityMetadatas.flatMap((entity) => [
      ...entity.uniques,
      ...entity.foreignKeys,
    ]);
    const { upQueries } = await db.driver.createSchemaBuilder().log();
    const sql = upQueries.map(({ query }) => query).join('\n');
    for (const name of names) {
      expect(
        metadata.filter((constraint) => constraint.name === name),
      ).toHaveLength(1);
      if (sql.includes(`DROP CONSTRAINT "${name}"`)) {
        expect(sql).toContain(`ADD CONSTRAINT "${name}"`);
      }
    }
  });

  it('rejects incidences pointing at another intake case', async () => {
    const insert = (caseId: string) =>
      db.query(
        `INSERT INTO case_incidence(case_id,intake_id,incidence_kind,summary,source_kind,source_key)
       VALUES ($1,$2,'missing_classification','Synthetic fixture','test_fixture','integrity') RETURNING case_id`,
        [caseId, intake],
      );
    await expect(insert(right)).rejects.toMatchObject({ code: '23503' });
    await expect(insert(left)).resolves.toEqual([{ case_id: left }]);
  });

  it('rejects responsibility and decision links from another case or scope', async () => {
    const request = randomUUID();
    const insert = (responsibility: string) =>
      db.query(
        `INSERT INTO reassignment_request(id,case_id,scope,expected_responsibility_id,requester_id,reason,source_kind,source_key)
       VALUES ($1,$2,'analyst',$3,$4,'Synthetic fixture','test_fixture','integrity') RETURNING id`,
        [request, left, responsibility, actor],
      );
    await expect(insert(otherCase)).rejects.toMatchObject({ code: '23503' });
    await expect(insert(otherScope)).rejects.toMatchObject({ code: '23503' });
    await expect(insert(expected)).resolves.toEqual([{ id: request }]);
    await expect(
      db.query(
        `UPDATE reassignment_request SET decision_outcome='approved',decided_at=clock_timestamp(),
       decided_by_id=$2,justification='Synthetic fixture',successor_responsibility_id=$3 WHERE id=$1`,
        [request, actor, otherScope],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    const stale = (expectedId: string, observedId: string | null) =>
      db.query(
        `INSERT INTO reassignment_stale_attempt
         (request_id,expected_responsibility_id,observed_responsibility_id,
          attempted_by_id,attempted_at,source_kind,source_key,case_id,scope)
         VALUES ($1,$2,$3,$4,clock_timestamp(),'test_fixture','integrity',$5,'analyst')
         RETURNING request_id`,
        [request, expectedId, observedId, actor, left],
      );
    await expect(stale(otherCase, null)).rejects.toMatchObject({
      code: '23503',
    });
    await expect(stale(expected, otherScope)).rejects.toMatchObject({
      code: '23503',
    });
    await expect(stale(expected, null)).resolves.toEqual([
      { request_id: request },
    ]);
  });
});
