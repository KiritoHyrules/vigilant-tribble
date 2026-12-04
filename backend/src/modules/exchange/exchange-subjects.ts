import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

export interface ExchangeSubject {
  readonly caseId: string;
  readonly kind: 'document_version';
  readonly id: string;
}

/** Decides whether the exact subject may leave in an exchange of that case. */
export abstract class ExchangeSubjects {
  abstract isDispatchable(
    tx: EntityManager,
    subject: ExchangeSubject,
  ): Promise<boolean>;
}

/**
 * Fails closed. Document versions belong to BE-009a, and which versions may
 * leave (for example after internal conformity) belongs to BE-009b. Until
 * those are integrated and ratified, no ordinary exchange is dispatchable.
 */
@Injectable()
export class PendingDocumentSubjects extends ExchangeSubjects {
  isDispatchable(): Promise<boolean> {
    return Promise.resolve(false);
  }
}
