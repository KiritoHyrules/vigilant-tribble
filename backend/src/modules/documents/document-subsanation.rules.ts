import { BadRequestException, ConflictException } from '@nestjs/common';
import type {
  DocumentReview,
  Observation,
  ReviewVersion,
} from './document-review.rules';

type ChangeLinkInput = Readonly<{
  changeId: string;
  aspectIds: readonly string[];
}>;

export type AttentionInput = Readonly<{
  observationId: string;
  attention: 'partial' | 'total';
  changes: readonly ChangeLinkInput[];
}>;

type Coverage = Readonly<{
  changeId: string;
  observationId: string;
  aspectIds: readonly string[];
}>;

export type SubsanationTrace = Readonly<{
  caseId: string;
  projectId: string;
  sourceReviewId: string;
  sourceVersionId: string;
  sourceEditRevision: number;
  sourceSha256: string;
  successorVersionId: string;
  successorEditRevision: number;
  successorSha256: string;
  status: 'registered';
  links: readonly Coverage[];
  pending: readonly Pick<Coverage, 'observationId' | 'aspectIds'>[];
}>;

/** P-02 port: verify a change of the successor addresses an exact source aspect. */
export interface DocumentChangeEvidence {
  verifiesChange(
    input: Readonly<{
      source: ReviewVersion;
      successor: ReviewVersion;
      observation: Observation;
      changeId: string;
      aspectId: string;
    }>,
  ): boolean;
}

export function registerSubsanationTrace(
  reviewed: DocumentReview,
  successor: ReviewVersion,
  declared: readonly AttentionInput[],
  evidence: DocumentChangeEvidence,
): SubsanationTrace {
  const source = reviewed.version;
  if (reviewed.status !== 'observed')
    throw new ConflictException('Source version is not observed.');
  if (
    successor.caseId !== source.caseId ||
    successor.projectId !== source.projectId ||
    successor.id === source.id ||
    successor.sha256 === source.sha256 ||
    successor.editRevision !== 0
  ) {
    throw new BadRequestException('Invalid successor snapshot.');
  }
  const visited = new Set<string>();
  const links: Coverage[] = [];
  if (!declared.length)
    throw new BadRequestException('Subsanation evidence is required.');
  const byObservation = new Map<string, Observation>();
  const remaining = new Map<string, readonly string[]>();
  for (const observation of reviewed.observations) {
    if (
      observation.versionId !== source.id ||
      observation.reviewId !== reviewed.task.reviewId ||
      byObservation.has(observation.id)
    ) {
      throw new BadRequestException('Invalid observation for subsanation.');
    }
    byObservation.set(observation.id, observation);
    remaining.set(observation.id, [...observation.aspectIds]);
  }
  for (const item of declared) {
    const observation = byObservation.get(item.observationId);
    if (!observation || visited.has(observation.id) || !item.changes.length) {
      throw new BadRequestException('Invalid observation for subsanation.');
    }
    visited.add(observation.id);
    const covered = new Set<string>();
    const changes = new Set<string>();
    for (const { changeId, aspectIds } of item.changes) {
      if (
        !changeId.trim() ||
        changes.has(changeId) ||
        !aspectIds.length ||
        new Set(aspectIds).size !== aspectIds.length
      ) {
        throw new BadRequestException('Invalid change for subsanation.');
      }
      changes.add(changeId);
      for (const aspectId of aspectIds) {
        if (
          !observation.aspectIds.includes(aspectId) ||
          !evidence.verifiesChange({
            source,
            successor,
            observation,
            changeId,
            aspectId,
          })
        ) {
          throw new BadRequestException(
            'Change does not resolve for this observation.',
          );
        }
        covered.add(aspectId);
      }
      links.push({
        changeId,
        observationId: observation.id,
        aspectIds: [...aspectIds],
      });
    }
    const pending = observation.aspectIds.filter((id) => !covered.has(id));
    if (item.attention !== (pending.length ? 'partial' : 'total')) {
      throw new BadRequestException(
        'Declared attention differs from the evidenced coverage.',
      );
    }
    remaining.set(observation.id, pending);
  }
  return {
    caseId: source.caseId,
    projectId: source.projectId,
    sourceReviewId: reviewed.task.reviewId,
    sourceVersionId: source.id,
    sourceEditRevision: source.editRevision,
    sourceSha256: source.sha256,
    successorVersionId: successor.id,
    successorSha256: successor.sha256,
    successorEditRevision: successor.editRevision,
    status: 'registered',
    links,
    pending: Array.from(remaining, ([observationId, aspectIds]) => ({
      observationId,
      aspectIds,
    })).filter(({ aspectIds }) => aspectIds.length > 0),
  };
}

/** Filter the same map in either direction, within one exact lineage. */
export function findTraceLinks(
  trace: SubsanationTrace,
  target: { observationId: string } | { changeId: string },
) {
  return trace.links.filter((link) =>
    'observationId' in target
      ? link.observationId === target.observationId
      : link.changeId === target.changeId,
  );
}
