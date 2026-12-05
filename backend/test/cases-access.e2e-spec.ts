import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { AccessPolicy } from '../src/common/security/access-policy';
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
  const outsideIntakeId = randomUUID();
  const space = `cases-${randomUUID()}`;
  const origin = 'http://127.0.0.1:5173';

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
    app.get(ConfigService).set('CORS_ORIGINS', origin);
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
    await db.query(
      `INSERT INTO case_intake(id,status,space_code,original_reference,case_id,source_kind,source_key)
       VALUES ($1,'confirmed',$2,'CASE-SCOPE-HIDDEN',$3,'test_fixture','cases-access')`,
      [outsideIntakeId, space, outsideId],
    );
    await db.query(
      `INSERT INTO case_incidence(case_id,incidence_kind,summary,source_kind,source_key)
       VALUES ($1,'incomplete_facts','Synthetic incident','test_fixture','cases-access')`,
      [caseId],
    );
    await db.query(
      `INSERT INTO case_institutional_document_ref
         (case_id,space_code,external_reference,document_kind,source_kind,source_key)
       VALUES ($1,$2,'SYNTHETIC-DOC','fixture','test_fixture','cases-access')`,
      [caseId, space],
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
    const detail = await agent
      .get(`${path}/${caseId}`)
      .set('Cookie', holderCookie)
      .expect(200);
    expect(detail.body).toMatchObject({
      id: caseId,
      incidences: [{ summary: 'Synthetic incident' }],
      institutionalDocuments: [{ externalReference: 'SYNTHETIC-DOC' }],
    });
    await expect(
      db.query(
        `SELECT case_id FROM audit_event
         WHERE actor_id=$1 AND action='case:read' AND kind='read'
         ORDER BY case_id NULLS FIRST`,
        [holderId],
      ),
    ).resolves.toEqual([{ case_id: null }, { case_id: caseId }]);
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

  it('rejects cross-case incidence links and denies case writes without attribution', async () => {
    await expect(
      db.query(
        `INSERT INTO case_incidence(case_id,intake_id,incidence_kind,summary,source_kind,source_key)
         VALUES ($1,$2,'incomplete_facts','Wrong case','test_fixture','cases-access')`,
        [caseId, outsideIntakeId],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'fk_case_incidence_intake_case',
    });
    const agent = request(app.getHttpServer());
    const provenance = { sourceKind: 'test_fixture', sourceKey: 'denied' };
    for (const [path, body] of [
      [
        '/api/v1/cases/incorporate',
        { ...provenance, spaceCode: space, originalReference: 'DENIED' },
      ],
      [
        `/api/v1/cases/${caseId}/assignments`,
        { ...provenance, holderId, scope: 'analyst' },
      ],
      [
        `/api/v1/cases/${caseId}/reassignment-requests`,
        { ...provenance, scope: 'analyst', reason: 'Synthetic request' },
      ],
    ] as const) {
      await agent
        .post(path)
        .set('Cookie', supervisorCookie)
        .set('Origin', origin)
        .set('X-TRASU-CSRF', '1')
        .send(body)
        .expect(403);
    }
  });

  it('denies reassignment when the holder changes after the policy check', async () => {
    const target = randomUUID();
    const sourceKey = `holder-recheck-${target}`;
    await db.query('INSERT INTO case_record(id) VALUES ($1)', [target]);
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'analyst',$2,clock_timestamp()-interval '1 minute','test_fixture',$3)`,
      [target, holderId, sourceKey],
    );

    const policy = app.get(AccessPolicy);
    const assertAllowed = policy.assertAllowed.bind(policy);
    const check = jest
      .spyOn(policy, 'assertAllowed')
      .mockImplementation(async (input) => {
        await assertAllowed(input);
        if (
          input.action === 'reassignment:request' &&
          input.resource.id === target
        ) {
          await db.query(
            'UPDATE responsibility SET ended_at=clock_timestamp() WHERE case_id=$1',
            [target],
          );
        }
      });

    try {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/cases/${target}/reassignment-requests`)
        .set('Cookie', holderCookie)
        .set('Origin', origin)
        .set('X-TRASU-CSRF', '1')
        .send({
          scope: 'analyst',
          reason: 'Synthetic request',
          sourceKind: 'test_fixture',
          sourceKey,
        })
        .expect(403);
      expect(response.body).toMatchObject({
        message: 'Only the current holder may request reassignment.',
      });
      await expect(
        db.query('SELECT id FROM reassignment_request WHERE case_id=$1', [
          target,
        ]),
      ).resolves.toEqual([]);
      await expect(
        db.query(
          "SELECT id FROM audit_event WHERE case_id=$1 AND action='reassignment:request'",
          [target],
        ),
      ).resolves.toEqual([]);
    } finally {
      check.mockRestore();
    }
  });

  it('admits only the effective holder of the exact case and scope to request reassignment', async () => {
    const agent = request(app.getHttpServer());
    const submit = (target: string, scope: string) =>
      agent
        .post(`/api/v1/cases/${target}/reassignment-requests`)
        .set('Cookie', holderCookie)
        .set('Origin', origin)
        .set('X-TRASU-CSRF', '1')
        .send({
          scope,
          reason: 'Synthetic request',
          sourceKind: 'test_fixture',
          sourceKey: 'exact-holder',
        });
    await submit(outsideId, 'analyst').expect(403);
    await submit(caseId, 'vocal').expect(403);
    await submit(caseId, 'analyst').expect(201);
    await submit(caseId, 'analyst').expect(409);
    await expect(
      db.query(
        `SELECT r.case_id, r.scope, r.requester_id, a.actor_id
         FROM reassignment_request r JOIN audit_event a ON a.resource_id = r.id
         WHERE r.source_key = $1 AND a.action = 'reassignment:request'`,
        ['exact-holder'],
      ),
    ).resolves.toEqual([
      {
        case_id: caseId,
        scope: 'analyst',
        requester_id: holderId,
        actor_id: holderId,
      },
    ]);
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

  it('excludes future responsibilities from current holders, filters and readiness', async () => {
    const vocal = randomUUID();
    const vocalCookie = await session(vocal, 'vocal');
    await db.query(
      "UPDATE case_record SET classification_code='ordinary' WHERE id=$1",
      [caseId],
    );
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'vocal',$2,clock_timestamp()+interval '1 day','test_fixture','cases-access')`,
      [caseId, vocal],
    );

    const agent = request(app.getHttpServer());
    const path = '/api/v1/cases';
    const expected = {
      id: caseId,
      currentHolders: [{ participantId: holderId }],
      readiness: { ordinaryAnalysisReady: false, missingScopes: ['vocal'] },
    };
    const detail = await agent
      .get(`${path}/${caseId}`)
      .set('Cookie', holderCookie)
      .expect(200);
    expect(detail.body).toMatchObject(expected);
    const { responsibilityHistory } = detail.body as {
      responsibilityHistory: { holderId: string }[];
    };
    expect(responsibilityHistory.map((item) => item.holderId)).toContain(vocal);

    const unassigned = await agent
      .get(path)
      .query({ spaceCode: space, unassigned: true })
      .set('Cookie', holderCookie)
      .expect(200);
    expect(unassigned.body).toMatchObject({ total: 1, data: [expected] });
    for (const query of [{ holderId: vocal }, { unassigned: false }]) {
      const excluded = await agent
        .get(path)
        .query({ ...query, spaceCode: space })
        .set('Cookie', holderCookie)
        .expect(200);
      expect(excluded.body).toMatchObject({ total: 0, data: [] });
    }
    await agent.get(`${path}/${caseId}`).set('Cookie', vocalCookie).expect(404);
  });

  it('keeps the total and page consistent as a responsibility becomes effective', async () => {
    const pendingCase = randomUUID();
    await db.query('INSERT INTO case_record(id) VALUES ($1)', [pendingCase]);
    await db.query(
      `INSERT INTO case_reference(case_id,space_code,original_reference,is_primary,source_kind,source_key)
       VALUES ($1,$2,'CASE-PAGE-BOUNDARY',true,'test_fixture','cases-access')`,
      [pendingCase, space],
    );
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'analyst',$2,clock_timestamp()+interval '1 day','test_fixture','cases-access')`,
      [pendingCase, holderId],
    );

    const original = db.query.bind(db);
    let intercepted = false;
    const probe = jest
      .spyOn(db, 'query')
      .mockImplementation(async (sql, params, runner) => {
        if (
          !runner ||
          !sql.startsWith('SELECT COUNT(*)::text AS total FROM case_record c')
        ) {
          return original<unknown>(sql, params, runner);
        }
        intercepted = true;
        await original(
          `UPDATE responsibility SET started_at=clock_timestamp()+interval '750 milliseconds'
         WHERE case_id=$1 AND holder_id=$2`,
          [pendingCase, holderId],
          runner,
        );
        const count = await original<unknown>(sql, params, runner);
        await original(
          `SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM started_at - clock_timestamp()) + 0.05))
         FROM responsibility WHERE case_id=$1 AND holder_id=$2`,
          [pendingCase, holderId],
          runner,
        );
        return count;
      });
    const page = () =>
      request(app.getHttpServer())
        .get('/api/v1/cases')
        .query({ spaceCode: space, reference: 'CASE-PAGE-BOUNDARY', limit: 1 })
        .set('Cookie', holderCookie);
    try {
      const response = await page().expect(200);
      expect(intercepted).toBe(true);
      expect(response.body).toMatchObject({ total: 0, data: [] });
    } finally {
      probe.mockRestore();
    }
    const next = await page().expect(200);
    expect(next.body).toMatchObject({ total: 1, data: [{ id: pendingCase }] });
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
