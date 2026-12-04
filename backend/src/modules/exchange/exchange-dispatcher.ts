import {
  ExchangeSimulator,
  type ExchangeDispatch,
  type ExchangeResult,
} from './exchange-simulator';

export const simulatedOutcomes = ['confirmed', 'timeout', 'error'] as const;

/**
 * Outbound port. Implementations run outside any database transaction and
 * may throw; the service records a thrown dispatch as an unknown outcome.
 */
export abstract class ExchangeDispatcher {
  abstract dispatch(command: ExchangeDispatch): Promise<ExchangeResult>;
}

/** The only adapter: synthetic results, no institutional API. */
export class SimulatedExchangeDispatcher extends ExchangeDispatcher {
  private readonly simulator: ExchangeSimulator;

  constructor(outcome: string | undefined) {
    super();
    const selected = outcome ?? 'confirmed';
    if (!(simulatedOutcomes as readonly string[]).includes(selected)) {
      throw new Error('EXCHANGE_SIMULATOR_OUTCOME is invalid.');
    }
    this.simulator = new ExchangeSimulator(
      selected as ExchangeResult['outcome'],
    );
  }

  dispatch(command: ExchangeDispatch): Promise<ExchangeResult> {
    return Promise.resolve(this.simulator.dispatch(command));
  }
}
