import { BadRequestException, ConflictException } from '@nestjs/common';

/** IDs and hash of the snapshot loaded from storage by the caller. */
export type ReviewVersion = Readonly<{
  caseId: string;
  projectId: string;
  id: string;
  sha256: string;
  editRevision: number;
}>;

export type ReviewAct = Readonly<{ actorId: string; at: string }>;
export type ReviewRoute = Readonly<{
  analystId: string;
  vocalId: string;
  basis: string;
}> &
  (
    | { kind: 'prior-review'; reviewerId: string }
    | { kind: 'direct-vocal'; verifiedReviewerAbsence: true }
  );

export type ObservationInput = Readonly<{
  id: string;
  anchor: string;
  reason: string;
  aspectIds: readonly string[];
}>;

export type Observation = ObservationInput &
  Readonly<{
    versionId: string;
    reviewId: string;
    act: ReviewAct;
  }>;

/** P-02 port: validate against the exact snapshot, never a different revision. */
export interface DocumentAnchorEvidence {
  hasAnchor(version: ReviewVersion, anchor: string): boolean;
  hasObservationAspect(
    version: ReviewVersion,
    anchor: string,
    aspectId: string,
  ): boolean;
}

type Pending = Readonly<{
  reviewId: string;
  stage: 'reviewer' | 'vocal';
  assigneeId: string;
  opened: ReviewAct;
}>;

type PriorApproval = Readonly<{ task: Pending; act: ReviewAct }>;

/** T05 depends on the exact pending task, not on how the Vocal will receive it. */
export function approvePriorDocumentReview(
  pending: Readonly<{ versionId: string; task: Pending }> | null,
  target: Readonly<{ versionId: string; reviewId: string }>,
  act: ReviewAct,
): PriorApproval {
  if (
    !pending ||
    pending.versionId !== target.versionId ||
    pending.task.reviewId !== target.reviewId ||
    pending.task.assigneeId !== act.actorId
  ) {
    throw new ConflictException('Review is not available.');
  }
  if (pending.task.stage !== 'reviewer')
    throw new ConflictException('Incompatible review decision.');
  return { task: pending.task, act };
}

type Submission = Readonly<{
  version: ReviewVersion;
  route: ReviewRoute;
  submitted: ReviewAct;
  objective?: string;
}>;

export type DocumentReview = Submission &
  (
    | { status: 'pending'; task: Pending; prior?: PriorApproval }
    | { status: 'vocal-enabled'; prior: PriorApproval }
    | {
        status: 'observed';
        task: Pending;
        prior?: PriorApproval;
        observations: readonly Observation[];
        returnedTo: 'analyst';
      }
    | {
        status: 'internally-conforming';
        task: Pending;
        prior?: PriorApproval;
        decision: ReviewAct;
      }
  );

/** The caller must resolve authority and route independently of the request. */
export function submitDocument(
  version: ReviewVersion,
  expectedRevision: number,
  existing: DocumentReview | null,
  route: ReviewRoute,
  reviewId: string,
  act: ReviewAct,
  evidence: Pick<DocumentAnchorEvidence, 'hasAnchor'>,
  objective?: string,
): DocumentReview {
  if (existing || version.editRevision !== expectedRevision) {
    throw new ConflictException('Version is already submitted or has changed.');
  }
  if (
    !route.basis.trim() ||
    !reviewId ||
    act.actorId !== route.analystId ||
    !route.vocalId ||
    (route.kind === 'prior-review'
      ? !route.reviewerId
      : route.verifiedReviewerAbsence !== true)
  ) {
    throw new ConflictException('Document route is not established.');
  }
  if (
    objective !== undefined &&
    (!objective.trim() || !evidence.hasAnchor(version, objective))
  ) {
    throw new BadRequestException('Review objective does not resolve.');
  }
  const reviewer = route.kind === 'prior-review';
  return {
    status: 'pending',
    version,
    route,
    submitted: act,
    objective,
    task: {
      reviewId,
      stage: reviewer ? 'reviewer' : 'vocal',
      assigneeId: reviewer ? route.reviewerId : route.vocalId,
      opened: act,
    },
  };
}

/** T06: invoke only after the route adapter has verified effective remittance. */
export function openVocalReview(
  state: DocumentReview,
  expectedVersionId: string,
  remittance: Readonly<{ reviewId: string; vocalId: string; act: ReviewAct }>,
): DocumentReview {
  if (
    state.status !== 'vocal-enabled' ||
    state.version.id !== expectedVersionId ||
    state.route.kind !== 'prior-review' ||
    !remittance.reviewId ||
    remittance.reviewId === state.prior.task.reviewId ||
    remittance.vocalId !== state.route.vocalId
  ) {
    throw new ConflictException('Vocal review is not available.');
  }
  return {
    ...state,
    status: 'pending',
    task: {
      reviewId: remittance.reviewId,
      stage: 'vocal',
      assigneeId: remittance.vocalId,
      opened: remittance.act,
    },
  };
}

export type ReviewDecision =
  | { kind: 'approve-prior' | 'conform-internally' }
  | { kind: 'observe'; observations: readonly ObservationInput[] };

export function decideDocumentReview(
  state: DocumentReview,
  target: Readonly<{ versionId: string; reviewId: string }>,
  act: ReviewAct,
  decision: ReviewDecision,
  evidence: DocumentAnchorEvidence,
): DocumentReview {
  if (
    state.status !== 'pending' ||
    state.version.id !== target.versionId ||
    state.task.reviewId !== target.reviewId ||
    state.task.assigneeId !== act.actorId ||
    (state.task.stage === 'vocal' &&
      state.route.kind === 'prior-review' &&
      !state.prior)
  ) {
    throw new ConflictException('Review is not available.');
  }
  const { task, prior, ...submission } = state;
  if (decision.kind === 'approve-prior') {
    return {
      ...submission,
      status: 'vocal-enabled',
      prior: approvePriorDocumentReview(
        { versionId: state.version.id, task },
        target,
        act,
      ),
    };
  }
  if (decision.kind === 'conform-internally' && task.stage === 'vocal') {
    return {
      ...submission,
      status: 'internally-conforming',
      task,
      prior,
      decision: act,
    };
  }
  if (decision.kind !== 'observe')
    throw new ConflictException('Incompatible review decision.');
  const ids = new Set<string>();
  if (!decision.observations.length)
    throw new BadRequestException('Observations are required.');
  const observations = decision.observations.map((input): Observation => {
    if (
      !input.id ||
      ids.has(input.id) ||
      !input.reason.trim() ||
      !input.anchor.trim() ||
      !evidence.hasAnchor(state.version, input.anchor) ||
      !input.aspectIds.length ||
      new Set(input.aspectIds).size !== input.aspectIds.length ||
      input.aspectIds.some(
        (id) =>
          !id.trim() ||
          !evidence.hasObservationAspect(state.version, input.anchor, id),
      )
    ) {
      throw new BadRequestException(
        'Observation does not resolve on the reviewed version.',
      );
    }
    ids.add(input.id);
    return {
      ...input,
      aspectIds: [...input.aspectIds],
      versionId: state.version.id,
      reviewId: task.reviewId,
      act,
    };
  });
  return {
    ...submission,
    status: 'observed',
    task,
    prior,
    observations,
    returnedTo: 'analyst',
  };
}
