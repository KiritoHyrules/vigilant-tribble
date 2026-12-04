import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { AccessPolicy } from '../../common/security/access-policy';
import type { CurrentActor } from '../../common/security/current-actor';
import { AuditService } from '../audit/audit.service';
import { exchangeActions } from './exchange.codes';
import { ExchangeDispatcher } from './exchange-dispatcher';
import type { ExchangeResult } from './exchange-simulator';
import { ExchangeSubjects } from './exchange-subjects';

type Action = (typeof exchangeActions)[keyof typeof exchangeActions];
export type AttemptOutcome = 'pending' | 'confirmed' | 'timeout' | 'error';
export type TreatmentDecision = 'retry_authorized' | 'escalated';

export interface ExchangeRow {
  id: string;
  case_id: string;
  subject_kind: 'document_version';
  subject_id: string;
  target_code: string;
  idempotency_key: string;
  payload_digest: Buffer;
  registered_by: string;
  registered_at: Date;
}

export interface AttemptRow {
  id: string;
  exchange_id: string;
  attempt_number: number;
  dispatched_by: string;
  started_at: Date;
  outcome: AttemptOutcome;
  completed_at: Date | null;
  confirmation_reference: string | null;
  failure_classification: string | null;
}

export interface TreatmentRow {
  id: string;
  attempt_id: string;
  decision: TreatmentDecision;
  note: string;
  decided_by: string;
  decided_at: Date;
}

export interface DerivationRow {
  id: string;
  case_id: string;
  destination: string;
  reason: string;
  registered_by: string;
  registered_at: Date;
}

export interface ExchangeInput {
  caseId: string;
  subjectKind: 'document_version';
  subjectId: string;
  targetCode: string;
  idempotencyKey: string;
}

export interface ExchangeRecord {
  exchange: ExchangeRow;
  attempts: AttemptRow[];
  treatments: TreatmentRow[];
}

function digest(input: ExchangeInput): Buffer {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.caseId,
        input.subjectKind,
        input.subjectId,
        input.targetCode,
      ]),
    )
    .digest();
}

const foreignKeyViolation = '23503';

@Injectable()
export class ExchangeService {
  constructor(
    private readonly database: DataSource,
    private readonly policy: AccessPolicy,
    private readonly audit: AuditService,
    private readonly subjects: ExchangeSubjects,
    private readonly dispatcher: ExchangeDispatcher,
  ) {}

  /**
   * Same key and same payload returns the existing exchange without new
   * evidence; the same key with another payload is a conflict, never a reuse.
   */
  async register(
    actor: CurrentActor,
    correlationId: string,
    input: ExchangeInput,
  ): Promise<{ exchange: ExchangeRow; created: boolean }> {
    await this.policy.assertAllowed({
      actor,
      action: exchangeActions.register,
      resource: { type: 'case', id: input.caseId },
    });
    const payload = digest(input);
    return this.database.transaction(async (tx) => {
      const existing = await this.byKey(tx, input.idempotencyKey);
      if (existing) return this.replay(existing, payload);
      await this.assertDispatchable(tx, input);
      const [inserted]: ExchangeRow[] = await this.mapForeignKey(() =>
        tx.query(
          `INSERT INTO exchange(case_id, subject_kind, subject_id, target_code, idempotency_key, payload_digest, registered_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
          [
            input.caseId,
            input.subjectKind,
            input.subjectId,
            input.targetCode,
            input.idempotencyKey,
            payload,
            actor.id,
          ],
        ),
      );
      if (!inserted) {
        const raced = await this.byKey(tx, input.idempotencyKey);
        if (!raced) throw new ConflictException();
        return this.replay(raced, payload);
      }
      await this.record(
        tx,
        actor,
        correlationId,
        exchangeActions.register,
        inserted.id,
        inserted.case_id,
      );
      return { exchange: inserted, created: true };
    });
  }

  /**
   * Reserves a pending attempt, dispatches outside any transaction, then
   * records the outcome. A thrown dispatch is recorded as unknown.
   */
  async dispatch(
    actor: CurrentActor,
    correlationId: string,
    id: string,
  ): Promise<AttemptRow> {
    await this.authorize(actor, exchangeActions.dispatch, id);
    const { exchange, attempt } = await this.database.transaction(
      async (tx) => {
        const locked = await this.lock(tx, id);
        const history = await this.attempts(tx, id);
        const latest = history.at(-1);
        if (history.some((item) => item.outcome === 'confirmed')) {
          throw new ConflictException('The exchange is already confirmed.');
        }
        if (latest?.outcome === 'pending') {
          throw new ConflictException('An attempt is still pending.');
        }
        if (
          latest?.outcome === 'timeout' &&
          (await this.latestTreatment(tx, latest.id))?.decision !==
            'retry_authorized'
        ) {
          throw new ConflictException(
            'An unknown outcome requires an authorized treatment.',
          );
        }
        await this.assertDispatchable(tx, {
          caseId: locked.case_id,
          subjectKind: locked.subject_kind,
          subjectId: locked.subject_id,
        });
        const [reserved]: AttemptRow[] = await tx.query(
          `INSERT INTO exchange_attempt(exchange_id, attempt_number, dispatched_by)
           VALUES ($1,$2,$3) RETURNING *`,
          [id, (latest?.attempt_number ?? 0) + 1, actor.id],
        );
        await this.record(
          tx,
          actor,
          correlationId,
          exchangeActions.dispatch,
          id,
          locked.case_id,
        );
        return { exchange: locked, attempt: reserved };
      },
    );

    let result: ExchangeResult;
    try {
      result = await this.dispatcher.dispatch({
        operationId: exchange.id,
        attemptId: attempt.id,
        idempotencyKey: exchange.idempotency_key,
        targetId: exchange.target_code,
        versionId: exchange.subject_id,
      });
    } catch {
      result = { outcome: 'timeout', delivery: 'unknown' };
    }

    return this.database.transaction(async (tx) => {
      // For UPDATE ... RETURNING the Postgres driver yields [rows, affectedCount].
      const [[completed]]: [AttemptRow[], number] = await tx.query(
        `UPDATE exchange_attempt SET outcome = $2, completed_at = clock_timestamp(),
           confirmation_reference = $3, failure_classification = $4
         WHERE id = $1 AND outcome = 'pending' RETURNING *`,
        [
          attempt.id,
          result.outcome,
          result.outcome === 'confirmed' ? result.confirmationReference : null,
          result.outcome === 'error' ? result.classification : null,
        ],
      );
      await this.record(
        tx,
        actor,
        correlationId,
        exchangeActions.outcome,
        id,
        exchange.case_id,
      );
      return completed;
    });
  }

  /** Treats the latest attempt when its outcome is unknown. */
  async treat(
    actor: CurrentActor,
    correlationId: string,
    id: string,
    attemptId: string,
    input: { decision: TreatmentDecision; note: string },
  ): Promise<TreatmentRow> {
    await this.authorize(actor, exchangeActions.treat, id);
    return this.database.transaction(async (tx) => {
      const locked = await this.lock(tx, id);
      const latest = (await this.attempts(tx, id)).at(-1);
      if (latest?.id !== attemptId || latest.outcome !== 'timeout') {
        throw new ConflictException(
          'Only the latest attempt with an unknown outcome can be treated.',
        );
      }
      if (
        (await this.latestTreatment(tx, latest.id))?.decision ===
        'retry_authorized'
      ) {
        throw new ConflictException('A retry is already authorized.');
      }
      const [treatment]: TreatmentRow[] = await tx.query(
        `INSERT INTO exchange_treatment(attempt_id, decision, note, decided_by)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [latest.id, input.decision, input.note.trim(), actor.id],
      );
      await this.record(
        tx,
        actor,
        correlationId,
        exchangeActions.treat,
        id,
        locked.case_id,
      );
      return treatment;
    });
  }

  async read(
    actor: CurrentActor,
    correlationId: string,
    id: string,
  ): Promise<ExchangeRecord> {
    await this.authorize(actor, exchangeActions.read, id);
    return this.audit.mandatoryRead(
      {
        actorId: actor.id,
        correlationId,
        occurredAt: new Date(),
        emitterCode: 'exchange_service',
        action: exchangeActions.read,
        resourceType: 'exchange',
        resourceId: id,
      },
      async (tx) => {
        const [exchange]: ExchangeRow[] = await tx.query(
          'SELECT * FROM exchange WHERE id = $1',
          [id],
        );
        if (!exchange) throw new NotFoundException();
        const treatments: TreatmentRow[] = await tx.query(
          `SELECT t.* FROM exchange_treatment t
           JOIN exchange_attempt a ON a.id = t.attempt_id
           WHERE a.exchange_id = $1 ORDER BY t.decided_at, t.id`,
          [id],
        );
        return {
          data: {
            exchange,
            attempts: await this.attempts(tx, id),
            treatments,
          },
        };
      },
    );
  }

  /** Attributable referral evidence; it does not execute the excluded route. */
  async derive(
    actor: CurrentActor,
    correlationId: string,
    input: { caseId: string; destination: string; reason: string },
  ): Promise<DerivationRow> {
    await this.policy.assertAllowed({
      actor,
      action: exchangeActions.derive,
      resource: { type: 'case', id: input.caseId },
    });
    return this.database.transaction(async (tx) => {
      const [derivation]: DerivationRow[] = await this.mapForeignKey(() =>
        tx.query(
          `INSERT INTO exchange_derivation(case_id, destination, reason, registered_by)
           VALUES ($1,$2,$3,$4) RETURNING *`,
          [
            input.caseId,
            input.destination.trim(),
            input.reason.trim(),
            actor.id,
          ],
        ),
      );
      await this.audit.recordEvent(tx, {
        actorId: actor.id,
        correlationId,
        occurredAt: new Date(),
        emitterCode: 'exchange_service',
        action: exchangeActions.derive,
        resourceType: 'exchange_derivation',
        resourceId: derivation.id,
        caseId: derivation.case_id,
        kind: 'success',
        resultCode: 'success',
      });
      return derivation;
    });
  }

  async readDerivation(
    actor: CurrentActor,
    correlationId: string,
    id: string,
  ): Promise<DerivationRow> {
    await this.policy.assertAllowed({
      actor,
      action: exchangeActions.readDerivation,
      resource: { type: 'exchange_derivation', id },
    });
    return this.audit.mandatoryRead(
      {
        actorId: actor.id,
        correlationId,
        occurredAt: new Date(),
        emitterCode: 'exchange_service',
        action: exchangeActions.readDerivation,
        resourceType: 'exchange_derivation',
        resourceId: id,
      },
      async (tx) => {
        const [derivation]: DerivationRow[] = await tx.query(
          'SELECT * FROM exchange_derivation WHERE id = $1',
          [id],
        );
        if (!derivation) throw new NotFoundException();
        return { data: derivation };
      },
    );
  }

  private authorize(actor: CurrentActor, action: Action, id: string) {
    return this.policy.assertAllowed({
      actor,
      action,
      resource: { type: 'exchange', id },
    });
  }

  private async assertDispatchable(
    tx: EntityManager,
    input: Pick<ExchangeInput, 'caseId' | 'subjectKind' | 'subjectId'>,
  ) {
    const allowed = await this.subjects.isDispatchable(tx, {
      caseId: input.caseId,
      kind: input.subjectKind,
      id: input.subjectId,
    });
    if (!allowed) {
      throw new UnprocessableEntityException(
        'The subject cannot be exchanged.',
      );
    }
  }

  private replay(existing: ExchangeRow, payload: Buffer) {
    if (!existing.payload_digest.equals(payload)) {
      throw new ConflictException(
        'The idempotency key is bound to another payload.',
      );
    }
    return { exchange: existing, created: false };
  }

  private async byKey(
    tx: EntityManager,
    key: string,
  ): Promise<ExchangeRow | undefined> {
    const [row]: ExchangeRow[] = await tx.query(
      'SELECT * FROM exchange WHERE idempotency_key = $1',
      [key],
    );
    return row;
  }

  private async lock(tx: EntityManager, id: string): Promise<ExchangeRow> {
    const [row]: ExchangeRow[] = await tx.query(
      'SELECT * FROM exchange WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!row) throw new NotFoundException();
    return row;
  }

  private attempts(tx: EntityManager, id: string): Promise<AttemptRow[]> {
    return tx.query(
      `SELECT * FROM exchange_attempt WHERE exchange_id = $1 ORDER BY attempt_number`,
      [id],
    );
  }

  private async latestTreatment(
    tx: EntityManager,
    attemptId: string,
  ): Promise<TreatmentRow | undefined> {
    const [row]: TreatmentRow[] = await tx.query(
      `SELECT * FROM exchange_treatment WHERE attempt_id = $1
       ORDER BY decided_at DESC, id DESC LIMIT 1`,
      [attemptId],
    );
    return row;
  }

  private async mapForeignKey<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === foreignKeyViolation
      ) {
        throw new UnprocessableEntityException('The case does not exist.');
      }
      throw error;
    }
  }

  private record(
    tx: EntityManager,
    actor: CurrentActor,
    correlationId: string,
    action: Action,
    id: string,
    caseId: string,
  ) {
    return this.audit.recordEvent(tx, {
      actorId: actor.id,
      correlationId,
      occurredAt: new Date(),
      emitterCode: 'exchange_service',
      action,
      resourceType: 'exchange',
      resourceId: id,
      caseId,
      kind: 'success',
      resultCode: 'success',
    });
  }
}
