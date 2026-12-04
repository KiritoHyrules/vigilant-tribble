import { createHash } from 'node:crypto';

export interface ExchangeDispatch {
  readonly operationId: string;
  readonly attemptId: string;
  readonly idempotencyKey: string;
  readonly targetId: string;
  readonly versionId: string;
}

export type ExchangeResult =
  | { readonly outcome: 'confirmed'; readonly confirmationReference: string }
  | { readonly outcome: 'timeout'; readonly delivery: 'unknown' }
  | { readonly outcome: 'error'; readonly classification: 'simulated_failure' };

/** An in-process test adapter. It neither sends requests nor keeps a ledger. */
export class ExchangeSimulator {
  constructor(private readonly outcome: ExchangeResult['outcome']) {}

  dispatch(command: ExchangeDispatch): ExchangeResult {
    switch (this.outcome) {
      case 'confirmed': {
        const digest = createHash('sha256')
          .update(
            JSON.stringify([
              command.operationId,
              command.idempotencyKey,
              command.targetId,
              command.versionId,
            ]),
          )
          .digest('hex');
        return {
          outcome: 'confirmed',
          confirmationReference: `simulated:${digest}`,
        };
      }
      case 'timeout':
        return { outcome: 'timeout', delivery: 'unknown' };
      case 'error':
        return { outcome: 'error', classification: 'simulated_failure' };
    }
  }
}
