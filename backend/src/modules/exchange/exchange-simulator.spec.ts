import { ExchangeSimulator } from './exchange-simulator';

describe('ExchangeSimulator', () => {
  const command = {
    operationId: 'operation-1',
    attemptId: 'attempt-1',
    idempotencyKey: 'logical-key-1',
    targetId: 'synthetic-destination',
    versionId: 'version-1',
  };

  it('returns the same synthetic confirmation for another attempt of the same exchange', () => {
    const simulator = new ExchangeSimulator('confirmed');
    const first = simulator.dispatch(command);
    if (first.outcome !== 'confirmed') {
      throw new Error(`Expected a confirmation, got ${first.outcome}`);
    }
    expect(first.confirmationReference).toMatch(/^simulated:[a-f0-9]{64}$/);
    expect(simulator.dispatch({ ...command, attemptId: 'attempt-2' })).toEqual(
      first,
    );
    expect(
      simulator.dispatch({ ...command, versionId: 'version-2' }),
    ).not.toEqual(first);
  });

  it('reports an ambiguous timeout without confirmation', () => {
    expect(new ExchangeSimulator('timeout').dispatch(command)).toEqual({
      outcome: 'timeout',
      delivery: 'unknown',
    });
  });

  it('reports a sanitized failure without confirmation', () => {
    expect(new ExchangeSimulator('error').dispatch(command)).toEqual({
      outcome: 'error',
      classification: 'simulated_failure',
    });
  });
});
