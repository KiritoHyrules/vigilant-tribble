import {
  ServiceUnavailableException,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import {
  AccessPolicy,
  type AccessRequest,
} from '../src/common/security/access-policy';
import { ResourceAccessPolicy } from '../src/common/security/resource-access.policy';
import { AuditService } from '../src/modules/audit/audit.service';
import { ExchangeDispatcher } from '../src/modules/exchange/exchange-dispatcher';
import {
  ExchangeSimulator,
  type ExchangeDispatch,
  type ExchangeResult,
} from '../src/modules/exchange/exchange-simulator';
import { ExchangeSubjects } from '../src/modules/exchange/exchange-subjects';

type Step = (command: ExchangeDispatch) => Promise<ExchangeResult>;

const confirmed: Step = (command) =>
  Promise.resolve(new ExchangeSimulator('confirmed').dispatch(command));
const timeout: Step = (command) =>
  Promise.resolve(new ExchangeSimulator('timeout').dispatch(command));
const failure: Step = (command) =>
  Promise.resolve(new ExchangeSimulator('error').dispatch(command));

class ScriptedDispatcher extends ExchangeDispatcher {
  readonly calls: ExchangeDispatch[] = [];
  steps: Step[] = [];

  dispatch(command: ExchangeDispatch): Promise<ExchangeResult> {
    this.calls.push(command);
    return (this.steps.shift() ?? confirmed)(command);
  }
}

/** Grants exchange actions to listed test actors; everything else stays on the production policy. */
const granted = new Set<string>();
class TestExchangePolicy extends ResourceAccessPolicy {
  isAllowed(request: AccessRequest): Promise<boolean> {
    if (
      granted.has(request.actor.id) &&
      /^(exchange|derivation):/.test(request.action)
    )
      return Promise.resolve(true);
    return super.isAllowed(request);
  }
}

describe('BE-012 exchange ledger over HTTP (PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let operator: string;
  let outsider: string;
  const operatorId = randomUUID();
  const caseId = randomUUID();
  const versions = new Set<string>();
  const dispatcher = new ScriptedDispatcher();
  const origin = 'http://127.0.0.1:5173';
  const path = '/api/v1/exchanges';

  async function session(participant: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest();
    await db.query(
      `INSERT INTO participant(id, display_name) VALUES ($1, 'Synthetic operator')`,
      [participant],
    );
    await db.query(
      `WITH added AS (
         INSERT INTO account(participant_id, login_key, password_hash)
         VALUES ($1,$2,'unusable-test-hash') RETURNING id
       )
       INSERT INTO auth_session(account_id, token_digest, issued_at, expires_at)
       SELECT id,$3,clock_timestamp(),clock_timestamp()+interval '1 hour' FROM added`,
      [participant, `exchange-${participant}`, digest],
    );
    return `trasu_session=${token}`;
  }

  function post(route: string, cookie: string, body?: object) {
    const call = request(app.getHttpServer())
      .post(route)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-TRASU-CSRF', '1');
    return body ? call.send(body) : call;
  }

  const get = (route: string, cookie: string) =>
    request(app.getHttpServer()).get(route).set('Cookie', cookie);

  function payload(overrides: Record<string, string> = {}) {
    const subjectId = randomUUID();
    versions.add(subjectId);
    return {
      caseId,
      subjectKind: 'document_version',
      subjectId,
      targetCode: 'synthetic-destination',
      idempotencyKey: `test:${randomUUID()}`,
      ...overrides,
    };
  }

  async function registered(): Promise<string> {
    const response = await post(path, operator, payload()).expect(201);
    return (response.body as { id: string }).id;
  }

  const attempts = (exchange: string) =>
    db.query<{ attempt_number: number; outcome: string }[]>(
      `SELECT attempt_number, outcome FROM exchange_attempt WHERE exchange_id = $1 ORDER BY attempt_number`,
      [exchange],
    );

  const events = (exchange: string) =>
    db
      .query<{ action: string }[]>(
        `SELECT action FROM audit_event WHERE resource_type = 'exchange' AND resource_id = $1
         ORDER BY recorded_at, id`,
        [exchange],
      )
      .then((rows) => rows.map((row) => row.action));

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AccessPolicy)
      .useClass(TestExchangePolicy)
      .overrideProvider(ExchangeDispatcher)
      .useValue(dispatcher)
      .overrideProvider(ExchangeSubjects)
      .useValue({
        isDispatchable: (_tx: unknown, subject: { id: string }) =>
          Promise.resolve(versions.has(subject.id)),
      })
      .compile();
    app = module.createNestApplication<INestApplication<App>>();
    app.get(ConfigService).set('CORS_ORIGINS', origin);
    setupApp(app);
    await app.init();
    db = app.get(DataSource);
    await db.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
    operator = await session(operatorId);
    outsider = await session(randomUUID());
    granted.add(operatorId);
  });

  beforeEach(() => {
    dispatcher.steps = [];
    dispatcher.calls.length = 0;
  });

  afterAll(async () => app?.close());

  it('registers once per key and refuses the same key with another payload', async () => {
    const input = payload();
    const first = await post(path, operator, input).expect(201);
    const body = first.body as { id: string; status: string };
    expect(body).toMatchObject({ caseId, status: 'registered', attempts: [] });
    expect(first.headers['cache-control']).toBe('no-store');

    const replay = await post(path, operator, input).expect(200);
    expect((replay.body as { id: string }).id).toBe(body.id);

    await post(path, operator, {
      ...input,
      targetCode: 'another-destination',
    }).expect(409);
    const [{ count }] = await db.query<{ count: string }[]>(
      'SELECT count(*) FROM exchange WHERE idempotency_key = $1',
      [input.idempotencyKey],
    );
    expect(count).toBe('1');
    expect(await events(body.id)).toEqual(['exchange:register']);
    const [linked] = await db.query<{ case_id: string; actor_id: string }[]>(
      `SELECT case_id, actor_id FROM audit_event WHERE resource_id = $1`,
      [body.id],
    );
    expect(linked).toEqual({ case_id: caseId, actor_id: operatorId });
  });

  it('confirms with synthetic evidence and refuses a second dispatch', async () => {
    const id = await registered();
    const attempt = await post(`${path}/${id}/attempts`, operator).expect(201);
    expect(attempt.body).toMatchObject({
      number: 1,
      outcome: 'confirmed',
      failureClassification: null,
    });
    expect(
      (attempt.body as { confirmationReference: string }).confirmationReference,
    ).toMatch(/^simulated:[0-9a-f]{64}$/);
    await post(`${path}/${id}/attempts`, operator).expect(409);
    expect(dispatcher.calls).toHaveLength(1);
    const read = await get(`${path}/${id}`, operator).expect(200);
    expect(read.body).toMatchObject({ status: 'confirmed' });
    expect(await events(id)).toEqual([
      'exchange:register',
      'exchange:dispatch',
      'exchange:outcome',
      'exchange:read',
    ]);
  });

  it('keeps a sanitized failure and retries with the same key in a new attempt', async () => {
    const id = await registered();
    dispatcher.steps = [failure, confirmed];
    const failed = await post(`${path}/${id}/attempts`, operator).expect(201);
    expect(failed.body).toMatchObject({
      outcome: 'error',
      failureClassification: 'simulated_failure',
      confirmationReference: null,
    });
    expect((await get(`${path}/${id}`, operator)).body).toMatchObject({
      status: 'failed',
    });
    await post(`${path}/${id}/attempts`, operator).expect(201);
    expect(await attempts(id)).toEqual([
      { attempt_number: 1, outcome: 'error' },
      { attempt_number: 2, outcome: 'confirmed' },
    ]);
    const [first, second] = dispatcher.calls;
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(second.attemptId).not.toBe(first.attemptId);
  });

  it('blocks an unknown outcome until an authorized treatment allows a retry', async () => {
    const id = await registered();
    dispatcher.steps = [timeout];
    const unknown = await post(`${path}/${id}/attempts`, operator).expect(201);
    const attemptId = (unknown.body as { id: string }).id;
    expect(unknown.body).toMatchObject({
      outcome: 'timeout',
      confirmationReference: null,
    });
    await post(`${path}/${id}/attempts`, operator).expect(409);

    const treat = `${path}/${id}/attempts/${attemptId}/treatments`;
    await post(treat, operator, { decision: 'escalated', note: ' ' }).expect(
      400,
    );
    await post(treat, operator, {
      decision: 'escalated',
      note: 'Synthetic escalation',
    }).expect(201);
    expect((await get(`${path}/${id}`, operator)).body).toMatchObject({
      status: 'escalated',
    });
    await post(`${path}/${id}/attempts`, operator).expect(409);

    await post(treat, operator, {
      decision: 'retry_authorized',
      note: 'Synthetic destination reported no receipt',
    }).expect(201);
    await post(treat, operator, {
      decision: 'retry_authorized',
      note: 'Twice',
    }).expect(409);
    await post(`${path}/${id}/attempts`, operator).expect(201);
    await post(treat, operator, {
      decision: 'escalated',
      note: 'Stale attempt',
    }).expect(409);
    expect(dispatcher.calls).toHaveLength(2);
    const read = await get(`${path}/${id}`, operator).expect(200);
    expect(read.body).toMatchObject({ status: 'confirmed' });
    expect(
      (read.body as { treatments: { decision: string }[] }).treatments.map(
        (item) => item.decision,
      ),
    ).toEqual(['escalated', 'retry_authorized']);
  });

  it('records a thrown dispatch as unknown, never as failure or success', async () => {
    const id = await registered();
    dispatcher.steps = [() => Promise.reject(new Error('socket hang up'))];
    const attempt = await post(`${path}/${id}/attempts`, operator).expect(201);
    expect(attempt.body).toMatchObject({ outcome: 'timeout' });
    expect(JSON.stringify(attempt.body)).not.toContain('socket');
  });

  it('commits the pending attempt before dispatching and serializes concurrent dispatches', async () => {
    const id = await registered();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let seen: { outcome: string }[] = [];
    dispatcher.steps = [
      async (command) => {
        // Another connection sees the committed reservation: no transaction spans the dispatch.
        seen = await db.query(
          'SELECT outcome FROM exchange_attempt WHERE id = $1',
          [command.attemptId],
        );
        await held;
        return new ExchangeSimulator('confirmed').dispatch(command);
      },
    ];
    const first = post(`${path}/${id}/attempts`, operator).then((r) => r);
    const deadline = Date.now() + 5000;
    while (dispatcher.calls.length === 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dispatcher.calls).toHaveLength(1);
    await post(`${path}/${id}/attempts`, operator).expect(409);
    release();
    expect((await first).status).toBe(201);
    expect(seen).toEqual([{ outcome: 'pending' }]);
    expect(await attempts(id)).toEqual([
      { attempt_number: 1, outcome: 'confirmed' },
    ]);
  });

  it('rolls back the registration when mandatory audit fails', async () => {
    const input = payload();
    jest
      .spyOn(app.get(AuditService), 'recordEvent')
      .mockRejectedValueOnce(new ServiceUnavailableException());
    await post(path, operator, input).expect(503);
    const rows = await db.query<unknown[]>(
      'SELECT 1 FROM exchange WHERE idempotency_key = $1',
      [input.idempotencyKey],
    );
    expect(rows).toHaveLength(0);
  });

  it('refuses ineligible subjects, unknown cases and bodies on dispatch', async () => {
    await post(path, operator, {
      ...payload(),
      subjectId: randomUUID(),
    }).expect(422);
    const strayCase = payload({ caseId: randomUUID() });
    await post(path, operator, strayCase).expect(422);
    await post(path, operator, { ...payload(), extra: true }).expect(400);
    await post(path, operator, {
      ...payload(),
      idempotencyKey: 'short',
    }).expect(400);
    const id = await registered();
    await post(`${path}/${id}/attempts`, operator, { force: true }).expect(400);
    expect(await attempts(id)).toEqual([]);
  });

  it('keeps exchange evidence append-only in PostgreSQL', async () => {
    const id = await registered();
    await post(`${path}/${id}/attempts`, operator).expect(201);
    await expect(
      db.query(`UPDATE exchange SET target_code = 'rewritten' WHERE id = $1`, [
        id,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.query(
        `UPDATE exchange_attempt SET outcome = 'error', failure_classification = 'simulated_failure',
         confirmation_reference = NULL WHERE exchange_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/never rewritten/);
    await expect(
      db.query('DELETE FROM exchange_attempt WHERE exchange_id = $1', [id]),
    ).rejects.toThrow(/never rewritten/);
  });

  it('records a special-route referral as evidence and reads it with audit', async () => {
    const created = await post('/api/v1/exchange-derivations', operator, {
      caseId,
      destination: 'Synthetic special route',
      reason: 'Fictitious referral',
    }).expect(201);
    const id = (created.body as { id: string }).id;
    const read = await get(
      `/api/v1/exchange-derivations/${id}`,
      operator,
    ).expect(200);
    expect(read.body).toMatchObject({
      caseId,
      destination: 'Synthetic special route',
    });
    const rows = await db.query<{ action: string; case_id: string | null }[]>(
      `SELECT action, case_id FROM audit_event WHERE resource_id = $1 ORDER BY recorded_at, id`,
      [id],
    );
    expect(rows).toEqual([
      { action: 'derivation:register', case_id: caseId },
      { action: 'derivation:read', case_id: null },
    ]);
    await post('/api/v1/exchange-derivations', operator, {
      caseId: randomUUID(),
      destination: 'Synthetic',
      reason: 'Unknown case',
    }).expect(422);
  });

  it('denies every route to actors without an exchange grant and requires a session', async () => {
    const id = await registered();
    await post(path, outsider, payload()).expect(403);
    await post(`${path}/${id}/attempts`, outsider).expect(403);
    await post(`${path}/${id}/attempts/${randomUUID()}/treatments`, outsider, {
      decision: 'escalated',
      note: 'No grant',
    }).expect(403);
    await get(`${path}/${id}`, outsider).expect(403);
    await post('/api/v1/exchange-derivations', outsider, {
      caseId,
      destination: 'Synthetic',
      reason: 'No grant',
    }).expect(403);
    await request(app.getHttpServer()).get(`${path}/${id}`).expect(401);
    expect(dispatcher.calls).toHaveLength(0);
    expect(await events(id)).toEqual(['exchange:register']);
  });
});

describe('BE-012 with the production policy and subjects', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<INestApplication<App>>();
    setupApp(app);
    await app.init();
  });

  afterAll(async () => app?.close());

  it('grants no exchange action and dispatches no document version yet', async () => {
    const policy = app.get(AccessPolicy);
    const actor = { id: randomUUID(), roles: ['support', 'auditor'] };
    for (const action of [
      'exchange:register',
      'exchange:dispatch',
      'exchange:treat',
      'exchange:read',
      'derivation:register',
      'derivation:read',
    ]) {
      expect(
        await policy.isAllowed({
          actor,
          action,
          resource: { type: 'exchange', id: randomUUID() },
        }),
      ).toBe(false);
    }
    const subjects = app.get(ExchangeSubjects);
    expect(
      await subjects.isDispatchable(app.get(DataSource).manager, {
        caseId: randomUUID(),
        kind: 'document_version',
        id: randomUUID(),
      }),
    ).toBe(false);
  });
});
