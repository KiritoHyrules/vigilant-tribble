import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';

describe('BE-014 maintenance HTTP with the production policy', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let owner: string;
  let other: string;
  let unlisted: string;
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const origin = 'http://127.0.0.1:5173';
  const path = '/api/v1/operations/interventions';
  const input = {
    reason: 'Synthetic maintenance',
    scope: 'Database links',
    observedMode: 'maintenance',
  };

  async function session(participant: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest();
    await db.query(
      `INSERT INTO participant(id, display_name) VALUES ($1, 'Synthetic support')`,
      [participant],
    );
    await db.query(
      `INSERT INTO participant_role(participant_id, role_code) VALUES ($1,'support')`,
      [participant],
    );
    await db.query(
      `WITH added AS (
         INSERT INTO account(participant_id, login_key, password_hash)
         VALUES ($1,$2,'unusable-test-hash') RETURNING id
       )
       INSERT INTO auth_session(account_id, token_digest, issued_at, expires_at)
       SELECT id,$3,clock_timestamp(),clock_timestamp()+interval '1 hour' FROM added`,
      [participant, `maintenance-${participant}`, digest],
    );
    return `trasu_session=${token}`;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    const config = app.get(ConfigService);
    config.set('CORS_ORIGINS', origin);
    config.set('OPERATIONS_OPERATOR_IDS', `${ownerId},${otherId}`);
    setupApp(app);
    await app.init();
    db = app.get(DataSource);
    await db.query(
      `INSERT INTO role(code,label) VALUES ('support','Support') ON CONFLICT DO NOTHING`,
    );
    owner = await session(ownerId);
    other = await session(otherId);
    unlisted = await session(randomUUID());
  });

  afterAll(async () => app?.close());

  function post(route: string, cookie: string, body?: object) {
    const call = request(app.getHttpServer())
      .post(route)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-TRASU-CSRF', '1');
    return body ? call.send(body) : call;
  }

  it('opens, verifies, closes and audits the exact intervention without claiming recovery', async () => {
    const created = await post(path, owner, input).expect(201);
    const opened = created.body as { id: string };
    const { id } = opened;
    expect(opened).toMatchObject({
      status: 'open',
      observedMode: 'maintenance',
      outcome: null,
      closedAt: null,
    });
    expect(opened).not.toHaveProperty('opened_by');
    await post(`${path}/${id}/verifications`, owner).expect(201);
    await post(`${path}/${id}/close`, owner).expect(200);
    const read = await request(app.getHttpServer())
      .get(`${path}/${id}`)
      .set('Cookie', owner)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    const result = read.body as { verifications: unknown[] };
    expect(result).toMatchObject({
      intervention: {
        id,
        status: 'closed',
        observedMode: 'maintenance',
        outcome: 'partial',
      },
      verifications: [{ foundationVisible: true, auditVisible: true }],
    });
    expect(result.verifications).toHaveLength(1);
    const events: { action: string }[] = await db.query(
      'SELECT action FROM audit_event WHERE resource_id=$1 ORDER BY action',
      [id],
    );
    expect(events.map(({ action }) => action)).toEqual([
      'operations:close',
      'operations:open',
      'operations:read',
      'operations:verify',
    ]);
  });

  it('denies unauthenticated, non-attributed and non-owner requests', async () => {
    const agent = request(app.getHttpServer());
    await agent.post(path).send(input).expect(401);
    await post(path, unlisted, input).expect(403);
    await agent
      .post(path)
      .set('Cookie', owner)
      .set('Origin', origin)
      .send(input)
      .expect(403);
    const created = await post(path, owner, input).expect(201);
    const { id } = created.body as { id: string };
    await agent.get(`${path}/${id}`).set('Cookie', other).expect(403);
    await post(`${path}/${id}/verifications`, other).expect(403);
    await post(`${path}/${id}/close`, other).expect(403);
    const ids: { closed_at: Date | null }[] = await db.query(
      'SELECT closed_at FROM maintenance_intervention WHERE id=$1',
      [id],
    );
    expect(ids).toEqual([{ closed_at: null }]);
  });

  it('rejects fields on bodyless transitions without changing state or audit', async () => {
    const created = await post(path, owner, input).expect(201);
    const { id } = created.body as { id: string };
    const snapshot = async (): Promise<unknown> => {
      const rows: unknown[] = await db.query(
        `SELECT to_jsonb(i) AS intervention,
          (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id)
           FROM maintenance_verification v WHERE v.intervention_id = i.id) AS checks,
          (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
           FROM audit_event a WHERE a.resource_id = i.id) AS audit
         FROM maintenance_intervention i WHERE i.id = $1`,
        [id],
      );
      return rows;
    };
    const before = await snapshot();
    for (const action of ['verifications', 'close']) {
      await post(`${path}/${id}/${action}`, owner, {
        observedMode: 'normal',
      }).expect(400);
      expect(await snapshot()).toEqual(before);
    }
  });
});
