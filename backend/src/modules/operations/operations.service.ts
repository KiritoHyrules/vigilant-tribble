import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { AccessPolicy } from '../../common/security/access-policy';
import type { CurrentActor } from '../../common/security/current-actor';
import { AuditService } from '../audit/audit.service';
import { operationsActions } from './operations.codes';

export const modes = ['normal', 'degraded', 'maintenance', 'unknown'] as const;
export type OperationalMode = (typeof modes)[number];
type Outcome = 'no_impact' | 'partial' | 'unverified';
type Action = (typeof operationsActions)[keyof typeof operationsActions];

interface Intervention {
  id: string;
  reason: string;
  scope: string;
  observed_mode: OperationalMode;
  opened_by: string;
  opened_at: Date;
  closed_by: string | null;
  closed_at: Date | null;
  outcome: Outcome | null;
}

interface Verification {
  id: string;
  intervention_id: string;
  recorded_by: string;
  recorded_at: Date;
  foundation_visible: boolean;
  audit_visible: boolean;
}

@Injectable()
export class OperationsService {
  constructor(
    private readonly database: DataSource,
    private readonly policy: AccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async open(
    actor: CurrentActor,
    correlationId: string,
    input: { reason: string; scope: string; observedMode: OperationalMode },
  ): Promise<Intervention> {
    const id = randomUUID();
    await this.authorize(actor, operationsActions.open, id);
    if (
      !input.reason.trim() ||
      input.reason.trim().length > 500 ||
      !input.scope.trim() ||
      input.scope.trim().length > 120 ||
      !modes.includes(input.observedMode)
    ) {
      throw new BadRequestException('Invalid intervention details.');
    }
    return this.database.transaction(async (tx) => {
      const [record]: Intervention[] = await tx.query(
        `INSERT INTO maintenance_intervention(id, opened_by, reason, scope, observed_mode)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [
          id,
          actor.id,
          input.reason.trim(),
          input.scope.trim(),
          input.observedMode,
        ],
      );
      await this.record(tx, actor, correlationId, operationsActions.open, id);
      return record;
    });
  }

  async verify(
    actor: CurrentActor,
    correlationId: string,
    id: string,
  ): Promise<Verification> {
    await this.authorize(actor, operationsActions.verify, id);
    return this.database.transaction(async (tx) => {
      await this.lockOpen(tx, id);
      // Read-only checks for the local database. This is not proof of recovery or audit immutability.
      const [checks]: Pick<
        Verification,
        'foundation_visible' | 'audit_visible'
      >[] = await tx.query(`
        SELECT NOT EXISTS (
          SELECT 1 FROM case_reference r LEFT JOIN case_record c ON c.id = r.case_id WHERE c.id IS NULL
        ) AS foundation_visible,
        NOT EXISTS (
          SELECT 1 FROM audit_event_read_ref r
          LEFT JOIN audit_event a ON a.id = r.event_id
          LEFT JOIN audit_event c ON c.id = r.consulted_event_id
          WHERE a.kind IS DISTINCT FROM 'read' OR c.id IS NULL
        ) AS audit_visible
      `);
      const [verification]: Verification[] = await tx.query(
        `INSERT INTO maintenance_verification(intervention_id, recorded_by, foundation_visible, audit_visible)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [id, actor.id, checks.foundation_visible, checks.audit_visible],
      );
      await this.record(tx, actor, correlationId, operationsActions.verify, id);
      return verification;
    });
  }

  async close(
    actor: CurrentActor,
    correlationId: string,
    id: string,
  ): Promise<Intervention> {
    await this.authorize(actor, operationsActions.close, id);
    return this.database.transaction(async (tx) => {
      const intervention = await this.lockOpen(tx, id);
      const [latest]: Verification[] = await tx.query(
        `SELECT * FROM maintenance_verification WHERE intervention_id = $1
         ORDER BY recorded_at DESC, id DESC LIMIT 1`,
        [id],
      );
      let outcome: Outcome = 'unverified';
      if (latest?.foundation_visible && latest.audit_visible) {
        if (intervention.observed_mode === 'normal') outcome = 'no_impact';
        if (
          intervention.observed_mode === 'degraded' ||
          intervention.observed_mode === 'maintenance'
        ) {
          outcome = 'partial';
        }
      }
      await tx.query(
        `UPDATE maintenance_intervention SET closed_by = $2, closed_at = clock_timestamp(),
         outcome = $3 WHERE id = $1`,
        [id, actor.id, outcome],
      );
      const [closed]: Intervention[] = await tx.query(
        'SELECT * FROM maintenance_intervention WHERE id = $1',
        [id],
      );
      await this.record(tx, actor, correlationId, operationsActions.close, id);
      return closed;
    });
  }

  async read(actor: CurrentActor, correlationId: string, id: string) {
    await this.authorize(actor, operationsActions.read, id);
    return this.audit.mandatoryRead(
      {
        actorId: actor.id,
        correlationId,
        occurredAt: new Date(),
        emitterCode: 'operations_service',
        action: operationsActions.read,
        resourceType: 'operations',
        resourceId: id,
      },
      async (tx) => {
        const [intervention]: Intervention[] = await tx.query(
          'SELECT * FROM maintenance_intervention WHERE id = $1',
          [id],
        );
        if (!intervention) throw new NotFoundException();
        const verifications: Verification[] = await tx.query(
          `SELECT * FROM maintenance_verification WHERE intervention_id = $1
           ORDER BY recorded_at, id`,
          [id],
        );
        return { data: { intervention, verifications } };
      },
    );
  }

  private authorize(actor: CurrentActor, action: Action, id: string) {
    return this.policy.assertAllowed({
      actor,
      action,
      resource: { type: 'operations', id },
    });
  }

  private async lockOpen(tx: EntityManager, id: string): Promise<Intervention> {
    const [record]: Intervention[] = await tx.query(
      'SELECT * FROM maintenance_intervention WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!record) throw new NotFoundException();
    if (record.closed_at)
      throw new ConflictException('Intervention is already closed.');
    return record;
  }

  private record(
    tx: EntityManager,
    actor: CurrentActor,
    correlationId: string,
    action: Action,
    id: string,
  ) {
    return this.audit.recordEvent(tx, {
      actorId: actor.id,
      correlationId,
      occurredAt: new Date(),
      emitterCode: 'operations_service',
      action,
      resourceType: 'operations',
      resourceId: id,
      kind: 'success',
      resultCode: 'success',
    });
  }
}
