import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { hashPassword } from './dist/modules/auth/password.js';
import {
  QpdfDocumentValidator,
  maxDocumentPdfBytes,
  validatedPdfSnapshot,
} from './dist/modules/documents/document-pdf.validation.js';

const scenario = process.argv[2];
const budget = Number(process.env.PDF_BUDGET_MS);
const database = 'i4_qpdf_full';
const login = 'i4-qpdf-fixture';
const password = process.env.I4_LOGIN_PASSWORD;
const proxyProof = randomBytes(32).toString('base64url');
const cases = '/api/v1/cases';
const qpdf = new QpdfDocumentValidator('/opt/qpdf/bin/qpdf-limited');
const require = createRequire(import.meta.url);
const hash = (bytes) => createHash('sha256').update(bytes);
const ms = (time) => Math.round(time);

async function seed() {
  const { default: db } = require('./dist/database/data-source.js');
  // Explicit allowlist: the PR's document migration is not part of this run.
  const migrations = [
    '1795770000000-DataFoundation',
    '1795824000000-AuditEvidence',
    '1795827600000-LocalAuthentication',
    '1795880000000-CasesIntakeAndIncidences',
    '1795881000000-CaseIncidenceIntegrity',
  ];
  db.setOptions({
    migrations: migrations.map((name) => `/app/dist/database/migrations/${name}.js`),
  });
  await db.initialize();
  try {
    // Do not migrate or seed an existing schema, even inside the lab network.
    assert.deepEqual(
      await db.query(`SELECT current_database() AS db, current_setting('port') AS port,
        (SELECT count(*)::int FROM pg_tables WHERE schemaname='public') AS tables`),
      [{ db: database, port: '55439', tables: 0 }],
    );
    assert.equal((await db.runMigrations()).length, migrations.length);
    const actor = randomUUID();
    const caseId = randomUUID();
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx.query("INSERT INTO participant(id,display_name) VALUES ($1,'Synthetic analyst')", [actor]);
      await tx.query("INSERT INTO role(code,label) VALUES ('analyst','Analyst') ON CONFLICT DO NOTHING");
      await tx.query("INSERT INTO participant_role(participant_id,role_code) VALUES ($1,'analyst')", [actor]);
      await tx.query('INSERT INTO account(participant_id,login_key,password_hash) VALUES ($1,$2,$3)', [actor, login, passwordHash]);
      await tx.query("INSERT INTO identification_space(code,label) VALUES ('i4_fixture','I4 fixture')");
      await tx.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
      await tx.query(`INSERT INTO case_reference(case_id,space_code,original_reference,is_primary,source_kind,source_key)
        VALUES ($1,'i4_fixture','LAB-QPDF-1',true,'test_fixture','qpdf-full')`, [caseId]);
      await tx.query(`INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
        VALUES ($1,'analyst',$2,clock_timestamp(),'test_fixture','qpdf-full')`, [caseId, actor]);
    });
    console.log(JSON.stringify({ seeded: true, migrations, postgres: await db.query('SHOW server_version') }));
  } finally {
    await db.destroy();
  }
}

const metric = (file) => readFileSync(`/sys/fs/cgroup/${file}`, 'utf8').trim();
const counters = (file) => Object.fromEntries(metric(file).split('\n').map((line) => {
  const [key, value] = line.split(' ');
  return [key, Number(value)];
}));

async function pdf(name, input, t0, snapshot = true) {
  const original = hash(input).digest('hex');
  const start = performance.now();
  let output;
  let status = 200;
  let rejection;
  try {
    if (snapshot) output = await validatedPdfSnapshot(input, qpdf);
    else await qpdf.assertStructure(input);
  } catch (error) {
    if (![400, 503].includes(error.getStatus?.())) throw error;
    status = error.getStatus();
    rejection = error.message;
  }
  const elapsed_ms = ms(performance.now() - start);
  assert.equal(hash(input).digest('hex'), original);
  if (output) {
    assert.ok(output.equals(input));
    assert.equal(hash(output).digest('hex'), original);
  }
  return {
    name, bytes: input.length, offset_ms: ms(start - t0), elapsed_ms, status,
    ...(output && { sha256: original }), ...(rejection && { rejection }),
  };
}

async function http(name, url, path, options, t0, check) {
  const start = performance.now();
  let status = 0;
  let ok = false;
  let error;
  try {
    const response = await fetch(url + path, {
      ...options,
      signal: AbortSignal.timeout(90_000),
    });
    status = response.status;
    const body = await response.text();
    ok = check(response, body);
  } catch (cause) {
    error = cause.name;
  }
  return { name, offset_ms: ms(start - t0), elapsed_ms: ms(performance.now() - start), status, ok, ...(error && { error }) };
}

async function run() {
  const [{ AppModule }, { setupApp }] = await Promise.all([
    import('./dist/app.module.js'),
    import('./dist/app.setup.js'),
  ]);
  const app = await NestFactory.create(AppModule, { logger: ['warn', 'error'], abortOnError: false });
  try {
    const cpuMax = metric('cpu.max');
    assert.equal(cpuMax, '10000 100000');
    assert.equal(metric('memory.max'), '536870912');
    assert.equal(metric('memory.swap.max'), '0');
    assert.equal(process.getuid(), 1000);
    await access('/tmp/trasu-qpdf-validation').then(
      () => assert.fail('PDF slot is already occupied'),
      (error) => assert.equal(error.code, 'ENOENT'),
    );
    setupApp(app);
    await app.listen(3000, '127.0.0.1');
    const url = await app.getUrl();
    const health = () => http('health', url, '/health', {}, performance.now(), (res) => res.ok);
    assert.equal((await health()).ok, true);

    const loadHttp = scenario === 'http' || scenario === 'mixed';
    let read;
    if (loadHttp) {
      const db = app.get(DataSource);
      const [{ case_id: caseId }] = await db.query("SELECT case_id FROM case_reference WHERE source_key='qpdf-full'");
      const token = randomBytes(32).toString('base64url');
      await db.query(`INSERT INTO auth_session(account_id, token_digest, issued_at, expires_at)
        SELECT id,$2,clock_timestamp(),clock_timestamp()+interval '5 minutes' FROM account WHERE login_key=$1`,
      [login, hash(token).digest()]);
      const options = { headers: { Cookie: `trasu_session=${token}` } };
      read = (t0) => Promise.all([
        http('list', url, cases, options, t0, (res, body) => res.ok && JSON.parse(body).data.some(({ id }) => id === caseId)),
        http('detail', url, `${cases}/${caseId}`, options, t0, (res, body) => res.ok && JSON.parse(body).id === caseId),
      ]);
      assert.ok((await read(performance.now())).every(({ ok }) => ok));
    }

    const fixtures = { corpus: ['valid', 'empty', 'recoverable'], max: ['max', 'valid'], heavy: ['heavy'], http: [], mixed: ['max'] };
    const inputs = Object.fromEntries(await Promise.all(fixtures[scenario].map(async (name) => [name, await readFile(`/lab/${name}.pdf`)])));
    if (inputs.max) assert.equal(inputs.max.length, maxDocumentPdfBytes);

    const before = { cpu: counters('cpu.stat'), memory: Number(metric('memory.current')) };
    const t0 = performance.now();
    let documents = [];
    let requests = [];
    if (scenario === 'corpus') {
      for (const [name, input] of Object.entries(inputs)) documents.push(await pdf(name, input, t0));
    } else if (scenario === 'max') {
      documents = await Promise.all([pdf('max', inputs.max, t0), pdf('busy', inputs.valid, t0, false)]);
    } else if (scenario === 'heavy') {
      documents = [await pdf('heavy', inputs.heavy, t0)];
    } else {
      const doc = inputs.max && pdf('max', inputs.max, t0);
      const attempt = http('login', url, '/api/v1/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'Origin': process.env.CORS_ORIGINS,
          'X-TRASU-CSRF': '1', 'X-Forwarded-Proto': 'https', 'X-TRASU-Proxy-Proof': proxyProof,
        },
        body: JSON.stringify({ login, password }),
      }, t0, (res) => res.status === 204 && /; Secure(?:;|$)/.test(res.headers.get('set-cookie') ?? ''));
      const waves = [0, 2000, 4000].map(async (wait) => {
        if (wait) await delay(wait);
        return read(t0);
      });
      const [result, loginResponse, ...reads] = await Promise.all([doc, attempt, ...waves]);
      documents = result ? [result] : [];
      requests = [loginResponse, ...reads.flat()];
    }

    const wall_ms = ms(performance.now() - t0);
    const cpu = counters('cpu.stat');
    const cpuMs = (cpu.usage_usec - before.cpu.usage_usec) / 1000;
    const memory_events = counters('memory.events');
    console.log(JSON.stringify({
      scenario, budget_ms: budget, wall_ms, documents, requests,
      cpu_max: cpuMax, cpu_ms: ms(cpuMs), cpu_percent_one_core: Number((100 * cpuMs / wall_ms).toFixed(2)),
      throttled_periods: cpu.nr_throttled - before.cpu.nr_throttled,
      cpu_periods: cpu.nr_periods - before.cpu.nr_periods,
      memory_before: before.memory, memory_peak: Number(metric('memory.peak')), memory_events,
    }));

    assert.ok(requests.every(({ ok }) => ok));
    if (scenario === 'corpus') {
      assert.deepEqual(documents.map(({ status }) => status), [200, 400, 400]);
      assert.equal(documents[1].rejection, 'Encrypted PDFs are not accepted.');
      assert.equal(documents[2].rejection, 'PDF structure was not accepted.');
    }
    if (scenario === 'max') assert.equal(documents[1].status, 503);
    if (scenario === 'heavy') assert.equal(documents[0].status, 503);
    if (inputs.max) assert.ok([200, 503].includes(documents[0].status));
    assert.equal(memory_events.oom, 0);
    assert.equal(memory_events.oom_kill, 0);
    assert.equal((await health()).ok, true);
    await assert.rejects(access('/tmp/trasu-qpdf-validation'), { code: 'ENOENT' });
  } finally {
    await app.close();
  }
}

assert.deepEqual(
  [process.env.POSTGRES_HOST, process.env.POSTGRES_PORT, process.env.POSTGRES_DB, process.env.POSTGRES_USER],
  ['postgres', '55439', database, database],
);
assert.ok(password?.length >= 15);
process.env.AUTH_LOOPBACK_PROXY_SECRET = proxyProof;
if (scenario === 'seed') await seed();
else {
  assert.ok(['corpus', 'max', 'heavy', 'http', 'mixed'].includes(scenario));
  await run();
}
