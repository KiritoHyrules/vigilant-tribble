import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AccessPolicy } from '../src/common/security/access-policy';
import { roleLabels } from '../src/modules/auth/identity.entity';

/**
 * Caracterización de la política VIGENTE (no ratifica permisos nuevos):
 * lo que hoy se concede se verifica por rol, y toda acción sin atribución
 * aprobada debe seguir denegada para todos los roles.
 */
const roles = Object.keys(roleLabels) as (keyof typeof roleLabels)[];

describe('Authorization matrix (current policy)', () => {
  let app: TestingModule;
  let db: DataSource;
  let policy: AccessPolicy;
  const byRole = new Map<string, string>();
  const disabledAnalyst = randomUUID();
  const analystWithoutAccount = randomUUID();
  const caseId = randomUUID();
  const eventId = randomUUID();

  const can = (
    actorId: string,
    action: string,
    type: string,
    id?: string,
    claimedRoles: string[] = [],
  ) =>
    policy.isAllowed({
      actor: { id: actorId, roles: claimedRoles },
      action,
      resource: { type, id },
    });

  beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [AppModule] }).compile();
    db = app.get(DataSource);
    policy = app.get(AccessPolicy);
    for (const role of roles) byRole.set(role, randomUUID());
    // Allowlists por participante: se prueba que el rol solo no basta.
    app
      .get(ConfigService)
      .set('OPERATIONS_OPERATOR_IDS', byRole.get('support'));
    app
      .get(ConfigService)
      .set(
        'AUDIT_READER_IDS',
        [byRole.get('auditor'), byRole.get('supervisor')].join(','),
      );
    for (const [code, label] of Object.entries(roleLabels)) {
      await db.query(
        'INSERT INTO role(code,label) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING',
        [code, label],
      );
    }
    const people: [string, string][] = [
      ...roles.map((r): [string, string] => [byRole.get(r)!, r]),
      [disabledAnalyst, 'analyst'],
      [analystWithoutAccount, 'analyst'],
    ];
    for (const [id, role] of people) {
      await db.query(
        'INSERT INTO participant(id,display_name) VALUES ($1,$2)',
        [id, `Synthetic ${role}`],
      );
      await db.query(
        'INSERT INTO participant_role(participant_id,role_code) VALUES ($1,$2)',
        [id, role],
      );
      if (id === analystWithoutAccount) continue;
      await db.query(
        `INSERT INTO account(participant_id,login_key,password_hash,disabled_at)
         VALUES ($1,$2,'unusable-test-hash',
           CASE WHEN $3::boolean THEN clock_timestamp() + interval '1 second' END)`,
        [id, `matrix-${id}`, id === disabledAnalyst],
      );
    }
    await db.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'analyst',$2,clock_timestamp(),'test_fixture','matrix')`,
      [caseId, byRole.get('analyst')],
    );
    await db.query(
      `INSERT INTO audit_event(id,correlation_id,emitter_code,action,resource_type,occurred_at,kind,result_code)
       VALUES ($1,$2,'audit_service','case:read','case',clock_timestamp(),'read','ok')`,
      [eventId, randomUUID()],
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(roles)('case:list: %s', async (role) => {
    await expect(can(byRole.get(role)!, 'case:list', 'case')).resolves.toBe(
      role === 'analyst' || role === 'vocal',
    );
  });

  it('case:list: cuenta deshabilitada y rol sin cuenta se deniegan', async () => {
    await expect(can(disabledAnalyst, 'case:list', 'case')).resolves.toBe(
      false,
    );
    await expect(can(analystWithoutAccount, 'case:list', 'case')).resolves.toBe(
      false,
    );
  });

  it.each(roles)('case:read de un expediente atribuido: %s', async (role) => {
    // Solo el titular vigente con rol coincidente; ningún otro rol, tampoco supervisor.
    await expect(
      can(byRole.get(role)!, 'case:read', 'case', caseId, [role]),
    ).resolves.toBe(role === 'analyst');
  });

  it('case:read: la cuenta deshabilitada no accede al expediente que tiene atribuido', async () => {
    const attributedCaseId = await createCase();
    await db.query(
      `INSERT INTO responsibility(case_id,scope,holder_id,started_at,source_kind,source_key)
       VALUES ($1,'analyst',$2,clock_timestamp(),'test_fixture','matrix')`,
      [attributedCaseId, disabledAnalyst],
    );
    await expect(
      can(disabledAnalyst, 'case:read', 'case', attributedCaseId),
    ).resolves.toBe(false);
  });

  it('case:read: una cuenta habilitada no accede a un expediente ajeno existente', async () => {
    const otherCaseId = await createCase();
    await expect(
      can(byRole.get('analyst')!, 'case:read', 'case', otherCaseId),
    ).resolves.toBe(false);
  });

  it.each(roles)(
    'audit:read de un evento exacto: %s (rol y lista configurada)',
    async (role) => {
      await expect(
        can(byRole.get(role)!, 'audit:read', 'audit_event', eventId),
      ).resolves.toBe(role === 'auditor'); // supervisor está en la lista pero no tiene el rol
    },
  );

  it('audit:read: un evento inexistente se deniega', async () => {
    await expect(
      can(byRole.get('auditor')!, 'audit:read', 'audit_event', randomUUID()),
    ).resolves.toBe(false);
  });

  it.each(roles)(
    'operations:open: %s (rol y lista configurada)',
    async (role) => {
      await expect(
        can(byRole.get(role)!, 'operations:open', 'operations', randomUUID()),
      ).resolves.toBe(role === 'support');
    },
  );

  const unratified: [string, string][] = [
    ['case:incorporate', 'intake'],
    ['case:assign', 'case'],
    ['reassignment:request', 'reassignment_request'],
    ['reassignment:decide', 'reassignment_request'],
    ['reassignment:treat', 'reassignment_request'],
    ['case:classify', 'case'],
    ['document:create', 'document_project'],
    ['audit:read', 'case'],
    ['audit:list', 'audit_event'],
    ['exchange:dispatch', 'exchange'],
  ];
  it.each(unratified)(
    'sin atribución aprobada, %s sobre %s se deniega a todos los roles',
    async (action, type) => {
      for (const role of roles) {
        for (const id of [caseId, eventId, randomUUID(), undefined]) {
          await expect(
            can(byRole.get(role)!, action, type, id, [role, 'supervisor']),
          ).resolves.toBe(false);
        }
      }
    },
  );

  it('ignora los roles declarados por el cliente y los identificadores mal formados', async () => {
    const outsider = byRole.get('exchange')!;
    await expect(
      can(outsider, 'case:list', 'case', undefined, ['analyst', 'vocal']),
    ).resolves.toBe(false);
    await expect(
      can('no-es-uuid', 'case:list', 'case', undefined, ['analyst']),
    ).resolves.toBe(false);
    await expect(
      can(byRole.get('analyst')!, 'case:read', 'case', 'no-es-uuid'),
    ).resolves.toBe(false);
    await expect(
      can(byRole.get('analyst')!, 'case:read', 'otro_recurso', caseId),
    ).resolves.toBe(false);
  });

  async function createCase(): Promise<string> {
    const id = randomUUID();
    await db.query('INSERT INTO case_record(id) VALUES ($1)', [id]);
    return id;
  }
});
