import type { EntityManager } from 'typeorm';
import type { CurrentActor } from '../../common/security/current-actor';
import type {
  Observation,
  ReviewAct,
  ReviewRoute,
  ReviewVersion,
} from './document-review.rules';
import type { SubsanationTrace } from './document-subsanation.rules';

export type ExactDocumentReview = ReviewVersion & { reviewId: string };

export type DocumentReviewDecisionRecord = Readonly<{ act: ReviewAct }> &
  (
    | Readonly<{ kind: 'approve-prior' | 'conform-internally' }>
    | Readonly<{ kind: 'observe'; observations: readonly Observation[] }>
  );

/** Future storage of validated domain facts in the caller's transaction. */
export interface DocumentReviewPersistence {
  // The observation decision and its observations are written together.
  appendDecision(
    target: ExactDocumentReview,
    decision: DocumentReviewDecisionRecord,
    tx: EntityManager,
  ): Promise<void>;

  // Use the same transaction as the successor registration.
  appendSubsanationTrace(
    trace: SubsanationTrace,
    tx: EntityManager,
  ): Promise<void>;
}

/** P-05: authorize the exact review, not a role or project alone. No default adapter. */
export interface DocumentReviewAuthority {
  assertPriorApproval(
    actor: CurrentActor,
    target: ExactDocumentReview,
    tx: EntityManager,
  ): Promise<void>;
}

/** P-06: references only. The adapter must persist evidence in the given transaction. */
export interface DocumentReviewAudit {
  recordPriorApproval(
    reference: ExactDocumentReview & {
      submissionId: string;
      actorId: string;
      occurredAt: string;
    },
    tx: EntityManager,
  ): Promise<void>;
}

/** P-04 / BE-011: resolve accredited facts under the case lock; null blocks submission. */
export interface DocumentReviewAssignments {
  resolveSubmissionRoute(
    actor: CurrentActor,
    version: ReviewVersion,
    tx: EntityManager,
  ): Promise<ReviewRoute | null>;
}
