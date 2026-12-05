import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  AccessPolicy,
  DenyAllAccessPolicy,
} from '../src/common/security/access-policy';
import { ResourceAccessPolicy } from '../src/common/security/resource-access.policy';
import cli from '../src/database/data-source';
import { OperationalMaintenance1795910400000 } from '../src/database/migrations/1795910400000-OperationalMaintenance';
import { AuditService } from '../src/modules/audit/audit.service';
import { OperationsService } from '../src/modules/operations/operations.service';

class TestPolicy extends AccessPolicy {
  isAllowed(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe('BE-014 operational maintenance', () => {
  beforeAll(async () => cli.initialize());
  afterAll(async () => {
    if (cli.isInitialized) await cli.destroy();
  });

  it('exposes exactly the intervention and verification tables for maintenance', async () => {
    const rows: unknown = await cli.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = current_schema()
      AND left(tablename, 12) = 'maintenance_' ORDER BY tablename
    `);
    expect(rows).toEqual(
      ['maintenance_intervention', 'maintenance_verification'].map(
        (tablename) => ({ tablename }),
      ),
    );
  });

  it('requires active support membership, explicit attribution, and ownership for existing interventions', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const unlisted = randomUUID();
    await cli.query(
      `INSERT INTO participant(id,display_name)
       VALUES ($1,'Synthetic owner'),($2,'Synthetic other'),($3,'Synthetic unlisted')`,
      [owner, other, unlisted],
    );
    await cli.query(
      `INSERT INTO role(code,label) VALUES ('support','Support') ON CONFLICT DO NOTHING`,
    );
    for (const id of [owner, other, unlisted]) {
      await cli.query(
        `INSERT INTO participant_role(participant_id,role_code) VALUES ($1,'support')`,
        [id],
      );
      await cli.query(
        `INSERT INTO account(participant_id,login_key,password_hash)
           VALUES ($1,$2,'unusable-test-hash')`,
        [id, `ops-${id}`],
      );
    }
    const policy = new ResourceAccessPolicy(
      cli,
      new ConfigService({ OPERATIONS_OPERATOR_IDS: `${owner},${other}` }),
    );
    const audit = new AuditService(cli, policy);
    const service = new OperationsService(cli, policy, audit);
    const input = {
      reason: 'Synthetic work',
      scope: 'Database',
      observedMode: 'unknown' as const,
    };
    const correlation = randomUUID();
    await expect(
      service.open({ id: unlisted, roles: ['support'] }, correlation, input),
    ).rejects.toMatchObject({ status: 403 });
    const opened = await service.open(
      { id: owner, roles: [] },
      correlation,
      input,
    );
    await expect(
      service.read({ id: other, roles: ['support'] }, correlation, opened.id),
    ).rejects.toMatchObject({ status: 403 });
    const mandatoryRead = audit.mandatoryRead.bind(audit);
    const dataQuery = cli.query.bind(cli);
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
    const queryProbe = jest
      .spyOn(cli, 'query')
      .mockImplementation((...args) => {
        if (auditing && !args[2])
          throw new Error('Second connection during audited read');
        return dataQuery<unknown>(...args);
      });
    try {
      await expect(
        service.read(
          { id: other, roles: ['support'] },
          randomUUID(),
          opened.id,
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(auditProbe).not.toHaveBeenCalled();

      const evidenceCount = async (): Promise<unknown> =>
        cli.query(
          `SELECT count(*)::int AS total FROM audit_event
           WHERE resource_id = $1 AND action = 'operations:read'`,
          [opened.id],
        );
      const before = await evidenceCount();
      await expect(
        service.read({ id: owner, roles: [] }, 'invalid', opened.id),
      ).rejects.toMatchObject({ status: 503 });
      expect(await evidenceCount()).toEqual(before);

      await expect(
        service.read({ id: owner, roles: [] }, correlation, opened.id),
      ).resolves.toMatchObject({
        intervention: { id: opened.id },
        verifications: [],
      });
    } finally {
      queryProbe.mockRestore();
      auditProbe.mockRestore();
    }
  });

  it('keeps observed mode distinct from closure and persists audited partial verification', async () => {
    const actor = { id: randomUUID(), roles: [] };
    await cli.query(
      'INSERT INTO participant(id, display_name) VALUES ($1,$2)',
      [actor.id, 'Synthetic maintenance actor'],
    );
    const policy = new TestPolicy();
    const service = new OperationsService(
      cli,
      policy,
      new AuditService(cli, policy),
    );
    const correlation = randomUUID();
    const opened = await service.open(actor, correlation, {
      reason: 'Synthetic inspection',
      scope: 'Database',
      observedMode: 'degraded',
    });
    expect(opened).toMatchObject({
      opened_by: actor.id,
      observed_mode: 'degraded',
      closed_at: null,
    });
    const denied = new OperationsService(
      cli,
      new DenyAllAccessPolicy(),
      new AuditService(cli, policy),
    );
    for (const action of ['verify', 'close', 'read'] as const) {
      await expect(
        denied[action](actor, correlation, opened.id),
      ).rejects.toMatchObject({ status: 403 });
    }
    const verified = await service.verify(actor, correlation, opened.id);
    expect(verified).toMatchObject({
      foundation_visible: true,
      audit_visible: true,
    });
    const outcomes = await Promise.allSettled([
      service.close(actor, correlation, opened.id),
      service.close(actor, correlation, opened.id),
    ]);
    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(outcomes.find(({ status }) => status === 'fulfilled')).toMatchObject(
      {
        value: {
          outcome: 'partial',
          observed_mode: 'degraded',
          closed_by: actor.id,
        },
      },
    );
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
    await cli.destroy();
    await cli.initialize();
    const detail = await service.read(actor, correlation, opened.id);
    expect(detail.intervention.outcome).toBe('partial');
    expect(detail.verifications.map((entry) => entry.id)).toEqual([
      verified.id,
    ]);
    const evidence: unknown = await cli.query(
      `SELECT action, kind, actor_id FROM audit_event
       WHERE resource_id = $1 AND correlation_id = $2 ORDER BY action`,
      [opened.id, correlation],
    );
    expect(evidence).toEqual([
      { action: 'operations:close', kind: 'success', actor_id: actor.id },
      { action: 'operations:open', kind: 'success', actor_id: actor.id },
      { action: 'operations:read', kind: 'read', actor_id: actor.id },
      { action: 'operations:verify', kind: 'success', actor_id: actor.id },
    ]);
    await expect(
      cli.query('DELETE FROM maintenance_intervention WHERE id = $1', [
        opened.id,
      ]),
    ).rejects.toMatchObject({ code: '23503' });
    const runner = cli.createQueryRunner();
    await runner.startTransaction();
    try {
      await expect(
        new OperationalMaintenance1795910400000().down(runner),
      ).rejects.toThrow('Cannot revert while maintenance history exists.');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    expect(await service.read(actor, randomUUID(), opened.id)).toEqual(detail);
  });

  it('denies by default and rolls back a close when its audit metadata is invalid', async () => {
    const actor = { id: randomUUID(), roles: ['support'] };
    await cli.query(
      'INSERT INTO participant(id, display_name) VALUES ($1,$2)',
      [actor.id, 'Synthetic actor'],
    );
    const input = {
      reason: 'Inspection',
      scope: 'Database',
      observedMode: 'normal',
    } as const;
    const policy = new TestPolicy();
    const audit = new AuditService(cli, policy);
    const denied = new OperationsService(cli, new DenyAllAccessPolicy(), audit);
    await expect(denied.open(actor, randomUUID(), input)).rejects.toMatchObject(
      { status: 403 },
    );
    const service = new OperationsService(cli, policy, audit);
    await expect(
      service.open(actor, randomUUID(), { ...input, reason: '' }),
    ).rejects.toMatchObject({ status: 400 });
    const opened = await service.open(actor, randomUUID(), input);
    await expect(service.close(actor, 'invalid', opened.id)).rejects.toThrow(
      'Invalid audit evidence',
    );
    expect(
      (await service.read(actor, randomUUID(), opened.id)).intervention
        .closed_at,
    ).toBeNull();
    expect(await service.close(actor, randomUUID(), opened.id)).toMatchObject({
      observed_mode: 'normal',
      outcome: 'unverified',
    });
  });

  it('records a failed audit-link check without claiming recovery', async () => {
    const actor = { id: randomUUID(), roles: [] };
    await cli.query(
      'INSERT INTO participant(id, display_name) VALUES ($1,$2)',
      [actor.id, 'Synthetic actor'],
    );
    const policy = new TestPolicy();
    const service = new OperationsService(
      cli,
      policy,
      new AuditService(cli, policy),
    );
    const correlationId = randomUUID();
    const intervention = await service.open(actor, correlationId, {
      reason: 'Integrity check',
      scope: 'Database',
      observedMode: 'maintenance',
    });
    const [{ id }]: { id: string }[] = await cli.query(
      `SELECT id FROM audit_event WHERE correlation_id = $1
       AND action = 'operations:open'`,
      [correlationId],
    );
    const consultedId = await cli.transaction((tx) =>
      new AuditService(cli, policy).recordEvent(tx, {
        actorId: actor.id,
        correlationId,
        occurredAt: new Date(),
        emitterCode: 'operations_service',
        action: 'operations:verify',
        resourceType: 'operations',
        resourceId: intervention.id,
        kind: 'success',
        resultCode: 'success',
      }),
    );
    // Reproduce inconsistent legacy data in the isolated test database only.
    await cli.query('INSERT INTO audit_event_read_ref VALUES ($1,$2)', [
      id,
      consultedId,
    ]);
    try {
      expect(
        await service.verify(actor, correlationId, intervention.id),
      ).toMatchObject({
        foundation_visible: true,
        audit_visible: false,
      });
      expect(
        await service.close(actor, correlationId, intervention.id),
      ).toMatchObject({
        observed_mode: 'maintenance',
        outcome: 'unverified',
      });
    } finally {
      await cli.query(
        'DELETE FROM audit_event_read_ref WHERE event_id = $1 AND consulted_event_id = $2',
        [id, consultedId],
      );
    }
  });
});
