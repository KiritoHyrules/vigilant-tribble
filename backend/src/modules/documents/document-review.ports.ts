import type { EntityManager } from 'typeorm';
import type { CurrentActor } from '../../common/security/current-actor';
import type { ReviewRoute, ReviewVersion } from './document-review.rules';

export type ExactDocumentReview = ReviewVersion & { reviewId: string };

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
