import { randomUUID } from 'node:crypto';
import source from '../../src/database/data-source';
import { hashPassword } from '../../src/modules/auth/password';

async function seed() {
  const password = process.env.TRASU_G2_PASSWORD;
  const port = Number(process.env.POSTGRES_PORT);
  if (
    process.env.NODE_ENV !== 'development' ||
    process.env.POSTGRES_HOST !== '127.0.0.1' ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port === 55432 ||
    !/^trasu_g2_[a-f0-9]{8}$/.test(process.env.POSTGRES_DB ?? '') ||
    process.env.POSTGRES_USER !== 'trasu_g2' ||
    !password ||
    !/^[a-f0-9]{32}$/.test(password)
  ) {
    throw new Error(
      'G2 requires an isolated loopback database and generated credentials.',
    );
  }
  const hash = await hashPassword(password);
  const actor = randomUUID();
  const visible = randomUUID();
  const hidden = randomUUID();
  await source.initialize();
  try {
    await source.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO participant(id,display_name) VALUES ($1,'Synthetic G2 analyst')`,
        [actor],
      );
      await tx.query(
        `INSERT INTO role(code,label) VALUES ('analyst','Analyst') ON CONFLICT DO NOTHING`,
      );
      await tx.query(
        `INSERT INTO participant_role(participant_id,role_code) VALUES ($1,'analyst')`,
        [actor],
      );
      await tx.query(
        `INSERT INTO account(participant_id,login_key,password_hash)
         VALUES ($1,'synthetic-g2',$2)`,
        [actor, hash],
      );
      await tx.query(
        `INSERT INTO identification_space(code,label) VALUES ('g2-fixture','Synthetic G2')`,
      );
      await tx.query(
        `INSERT INTO case_record(id,classification_code,operational_summary) VALUES
         ($1,'ordinary','Resumen sintético G2'),($2,'ordinary','Expediente fuera de alcance')`,
        [visible, hidden],
      );
      await tx.query(
        `INSERT INTO case_reference(case_id,space_code,original_reference,is_primary,source_kind,source_key)
         VALUES ($1,'g2-fixture','G2-SYNTHETIC-VISIBLE',true,'test_fixture','g2'),
                ($2,'g2-fixture','G2-SYNTHETIC-HIDDEN',true,'test_fixture','g2')`,
        [visible, hidden],
      );
      await tx.query(
        `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
         VALUES ($1,'analyst',$2,clock_timestamp()-interval '1 hour','test_fixture','g2')`,
        [visible, actor],
      );
    });
    process.stdout.write(JSON.stringify({ actor, visible, hidden }));
  } finally {
    await source.destroy();
  }
}

void seed().catch(() => {
  process.stderr.write(
    'G2 fixture setup failed; check isolated database configuration.\n',
  );
  process.exitCode = 1;
});
