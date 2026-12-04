import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { AuditService } from '../src/modules/audit/audit.service';

describe('RF-023 exact audit evidence over HTTP', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let reader: string;
  let unlistedAuditor: string;
  let listedSupport: string;
  let target: string;
  const readerId = randomUUID();
  const supportId = randomUUID();
  const path = '/api/v1/audit/events';

  async function session(participant: string, role: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest();
    await db.query(
      `INSERT INTO participant(id, display_name) VALUES ($1, 'Synthetic reader')`,
      [participant],
    );
    await db.query(
      `INSERT INTO participant_role(participant_id, role_code) VALUES ($1,$2)`,
      [participant, role],
    );
    await db.query(
      `WITH added AS (
         INSERT INTO account(participant_id, login_key, password_hash)
         VALUES ($1,$2,'unusable-test-hash') RETURNING id
       )
       INSERT INTO auth_session(account_id, token_digest, issued_at, expires_at)
       SELECT id,$3,clock_timestamp(),clock_timestamp()+interval '1 hour' FROM added`,
      [participant, `audit-${participant}`, digest],
    );
    return `trasu_session=${token}`;
  }

  const readEvents = (consulted: string) =>
    db.query<{ actor_id: string; kind: string; consulted_event_id: string }[]>(
      `SELECT e.actor_id, e.kind, r.consulted_event_id
       FROM audit_event e JOIN audit_event_read_ref r ON r.event_id = e.id
       WHERE e.action = 'audit:read' AND r.consulted_event_id = $1`,
      [consulted],
    );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    const config = app.get(ConfigService);
    config.set('AUDIT_READER_IDS', `${readerId},${supportId}`);
    setupApp(app);
    await app.init();
    db = app.get(DataSource);
    await db.query(
      `INSERT INTO role(code,label) VALUES ('auditor','Auditor'),('support','Support') ON CONFLICT DO NOTHING`,
    );
    reader = await session(readerId, 'auditor');
    unlistedAuditor = await session(randomUUID(), 'auditor');
    listedSupport = await session(supportId, 'support');
    target = await app.get(AuditService).recordUnsuccessful({
      emitterCode: 'audit_service',
      correlationId: randomUUID(),
      action: 'auth:login',
      resourceType: 'account',
      occurredAt: new Date(),
      kind: 'denied',
      resultCode: 'denied',
    });
  });

  afterAll(async () => app?.close());

  it('returns the exact event to a listed auditor and records the disclosure', async () => {
    const response = await request(app.getHttpServer())
      .get(`${path}/${target}`)
      .set('Cookie', reader)
      .expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      id: target,
      action: 'auth:login',
      kind: 'denied',
      resultCode: 'denied',
    });
    expect(await readEvents(target)).toEqual([
      { actor_id: readerId, kind: 'read', consulted_event_id: target },
    ]);
  });

  it.each([
    ['an auditor outside the allowlist', () => unlistedAuditor],
    ['a listed actor without the auditor role', () => listedSupport],
  ])('denies %s without recording a disclosure', async (_label, cookie) => {
    const before = (await readEvents(target)).length;
    await request(app.getHttpServer())
      .get(`${path}/${target}`)
      .set('Cookie', cookie())
      .expect(403);
    expect(await readEvents(target)).toHaveLength(before);
  });

  it('answers a missing event like a denied one', async () => {
    const missing = randomUUID();
    const denied = await request(app.getHttpServer())
      .get(`${path}/${missing}`)
      .set('Cookie', reader)
      .expect(403);
    const outside = await request(app.getHttpServer())
      .get(`${path}/${target}`)
      .set('Cookie', unlistedAuditor)
      .expect(403);
    const stable = ({
      statusCode,
      error,
      message,
    }: Record<string, unknown>) => ({
      statusCode,
      error,
      message,
    });
    expect(stable(denied.body as Record<string, unknown>)).toEqual(
      stable(outside.body as Record<string, unknown>),
    );
    expect(await readEvents(missing)).toHaveLength(0);
  });

  it('requires a session and a UUID, and offers no collection route', async () => {
    await request(app.getHttpServer()).get(`${path}/${target}`).expect(401);
    await request(app.getHttpServer())
      .get(`${path}/not-a-uuid`)
      .set('Cookie', reader)
      .expect(400);
    await request(app.getHttpServer())
      .get(path)
      .set('Cookie', reader)
      .expect(404);
  });
});
