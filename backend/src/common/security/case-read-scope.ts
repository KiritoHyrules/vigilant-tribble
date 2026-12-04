/** Effective responsibilities must have started and remain open. */
export function currentResponsibility(
  alias: 'r' | 'hr' | 'ur',
  clock: 'wall' | 'transaction' = 'wall',
): string {
  const now =
    clock === 'transaction' ? 'transaction_timestamp()' : 'clock_timestamp()';
  return `${alias}.ended_at IS NULL AND ${alias}.started_at <= ${now}`;
}

/** Accepts only internal SQL identifiers and bound-parameter positions. */
export function caseReadScope(
  caseColumn: 'c.id',
  actorParameter: '$1' | '$2',
  clock?: 'wall' | 'transaction',
): string {
  return `EXISTS (
    SELECT 1 FROM responsibility r
    JOIN participant_role pr ON pr.participant_id = r.holder_id AND pr.role_code = r.scope
    JOIN account a ON a.participant_id = r.holder_id AND a.disabled_at IS NULL
    WHERE r.case_id = ${caseColumn} AND r.holder_id = ${actorParameter}
      AND ${currentResponsibility('r', clock)}
  )`;
}
