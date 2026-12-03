import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { AuditService } from '../src/modules/audit/audit.service';

describe('Case reads with production access policy', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let holderCookie: string;
  let supervisorCookie: string;
  const holderId = randomUUID();
  const supervisorId = randomUUID();
  const caseId = randomUUID();
  const outsideId = randomUUID();
  const space = `cases-${randomUUID()}`;

  async function session(actor: string, role: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest();
    await db.query('INSERT INTO participant(id,display_name) VALUES ($1,$2)', [
      actor,
      'Synthetic actor',
    ]);
    await db.query(
      'INSERT INTO role(code,label) VALUES ($1,$1) ON CONFLICT DO NOTHING',
      [role],
    );
    await db.query(
      'INSERT INTO participant_role(participant_id,role_code) VALUES ($1,$2)',
      [actor, role],
    );
    await db.query(
      `WITH account_created AS (
        INSERT INTO account(participant_id,login_key,password_hash)
        VALUES ($1,$2,'unusable-test-hash') RETURNING id
      )
      INSERT INTO auth_session(account_id,token_digest,issued_at,expires_at)
      SELECT id,$3,clock_timestamp(),clock_timestamp()+interval '1 hour' FROM account_created`,
      [actor, `cases-${actor}`, digest],
    );
    return `trasu_session=${token}`;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    setupApp(app);
    await app.init();
    db = app.get(DataSource);
    holderCookie = await session(holderId, 'analyst');
    supervisorCookie = await session(supervisorId, 'supervisor');
    await db.query(
      'INSERT INTO identification_space(code,label) VALUES ($1,$1)',
      [space],
    );
    await db.query('INSERT INTO case_record(id) VALUES ($1),($2)', [
      caseId,
      outsideId,
    ]);
    await db.query(
      `INSERT INTO case_reference(case_id,space_code,original_reference,is_primary,source_kind,source_key)
       VALUES ($1,$3,'CASE-SCOPE-VISIBLE',true,'test_fixture','cases-access'),
              ($2,$3,'CASE-SCOPE-HIDDEN',true,'test_fixture','cases-access')`,
      [caseId, outsideId, space],
    );
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'analyst',$2,clock_timestamp(),'test_fixture','cases-access')`,
      [caseId, holderId],
    );
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('filters by effective attribution before counting or paging, without a supervisor shortcut', async () => {
    const agent = request(app.getHttpServer());
    const path = '/api/v1/cases';
    await agent.get(path).expect(401);
    const result = await agent
      .get(path)
      .query({ spaceCode: space, reference: 'CASE-SCOPE', limit: 1 })
      .set('Cookie', holderCookie)
      .set('X-Roles', 'supervisor')
      .expect(200);
    expect(result.body).toMatchObject({ total: 1, data: [{ id: caseId }] });
    const forbidden = await agent
      .get(path)
      .query({ spaceCode: space })
      .set('Cookie', supervisorCookie)
      .expect(403);
    expect(forbidden.body).not.toHaveProperty('data');
    await agent
      .get(`${path}/${caseId}`)
      .set('Cookie', holderCookie)
      .expect(200);
    const hidden = await agent
      .get(`${path}/${outsideId}`)
      .set('Cookie', holderCookie)
      .expect(404);
    const absent = await agent
      .get(`${path}/${randomUUID()}`)
      .set('Cookie', holderCookie)
      .expect(404);
    expect(hidden.body).toMatchObject({
      statusCode: 404,
      message: 'Case not found.',
    });
    expect(absent.body).toMatchObject({
      statusCode: 404,
      message: 'Case not found.',
    });
  });

  it('returns no case data if mandatory audit cannot be persisted', async () => {
    const audit = app.get(AuditService);
    const persist = audit.recordEvent.bind(audit);
    const probe = jest
      .spyOn(audit, 'recordEvent')
      .mockImplementation((tx, event) =>
        persist(tx, { ...event, actorId: randomUUID() }),
      );
    try {
      for (const path of ['/api/v1/cases', `/api/v1/cases/${caseId}`]) {
        const result = await request(app.getHttpServer())
          .get(path)
          .set('Cookie', holderCookie)
          .expect(503);
        expect(result.body).not.toHaveProperty('data');
        expect(result.body).not.toHaveProperty('id');
        expect(result.body).not.toHaveProperty('total');
      }
    } finally {
      probe.mockRestore();
    }
  });

  it('does not borrow a second pool connection while auditing case reads', async () => {
    const audit = app.get(AuditService);
    const mandatoryRead = audit.mandatoryRead.bind(audit);
    const globalQuery = db.query.bind(db);
    let auditing = false;
    const auditProbe = jest
      .spyOn(audit, 'mandatoryRead')
      .mockImplementation(async (...args) => {
        auditing = true;
        try {
          return await mandatoryRead(...args);
        } finally {
          auditing = false;
        }
      });
    const queryProbe = jest.spyOn(db, 'query').mockImplementation((...args) => {
      if (auditing && !args[2])
        throw new Error('Second pool checkout during mandatory read');
      return globalQuery<unknown>(...args);
    });
    try {
      for (const path of ['/api/v1/cases', `/api/v1/cases/${caseId}`]) {
        await request(app.getHttpServer())
          .get(path)
          .set('Cookie', holderCookie)
          .expect(200);
      }
    } finally {
      queryProbe.mockRestore();
      auditProbe.mockRestore();
    }
  });
});
