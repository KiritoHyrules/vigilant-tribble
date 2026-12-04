import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { CurrentActor } from '../../common/security/current-actor';
import {
  approvePriorDocumentReview,
  type ReviewVersion,
} from './document-review.rules';
import type {
  DocumentReviewAudit,
  DocumentReviewAuthority,
  ExactDocumentReview,
} from './document-review.ports';

/** Internal core for the proposed schema. Not registered as a Nest provider. */
export class DocumentReviewService {
  constructor(
    private readonly db: DataSource,
    private readonly authority: DocumentReviewAuthority,
    private readonly audit: DocumentReviewAudit,
  ) {}

  approvePrior(actor: CurrentActor, target: ExactDocumentReview) {
    const { caseId, projectId, id, editRevision, sha256, reviewId } = target;
    const exact = { caseId, projectId, id, editRevision, sha256, reviewId };
    return this.db.transaction('READ COMMITTED', async (tx) => {
      // BE-001: serialize against case/assignment changes before locking the review.
      const cases: { id: string }[] = await tx.query(
        'SELECT id FROM case_record WHERE id=$1 FOR UPDATE',
        [exact.caseId],
      );
      if (!cases.length) throw new NotFoundException();
      await this.authority.assertPriorApproval(actor, exact, tx);

      const [review]: {
        submission_id: string;
        stage: 'reviewer' | 'vocal';
        assigned_to: string;
        opened_at: string;
        opened_by: string;
      }[] = await tx.query(
        `SELECT r.submission_id, r.stage, r.assigned_to, r.opened_at::text, r.opened_by
         FROM document_review r
         JOIN document_review_submission s ON s.id=r.submission_id
         JOIN document_version v ON v.id=s.version_id
         JOIN document_project p ON p.id=v.project_id
         WHERE p.case_id=$1 AND p.id=$2 AND v.id=$3 AND r.id=$4
           AND s.edit_revision=$5 AND s.content_sha256=decode($6,'hex')
         FOR UPDATE OF r`,
        [
          exact.caseId,
          exact.projectId,
          exact.id,
          exact.reviewId,
          exact.editRevision,
          exact.sha256,
        ],
      );
      if (!review) throw new NotFoundException();

      // Read in a separate statement after acquiring the lock (fresh RC snapshot).
      const [{ decided, now }]: { decided: boolean; now: string }[] =
        await tx.query(
          `SELECT EXISTS(SELECT 1 FROM document_review_decision WHERE review_id=$1) AS decided,
                  clock_timestamp()::text AS now`,
          [exact.reviewId],
        );
      const approval = approvePriorDocumentReview(
        decided
          ? null
          : {
              versionId: exact.id,
              task: {
                reviewId: exact.reviewId,
                stage: review.stage,
                assigneeId: review.assigned_to,
                opened: { actorId: review.opened_by, at: review.opened_at },
              },
            },
        { versionId: exact.id, reviewId: exact.reviewId },
        { actorId: actor.id, at: now },
      );
      const inserted: { review_id: string }[] = await tx.query(
        `INSERT INTO document_review_decision (review_id, stage, actor_id, opened_at, kind, decided_at)
         VALUES ($1, 'reviewer', $2, $3, 'approve-prior', $4)
         ON CONFLICT (review_id) DO NOTHING RETURNING review_id`,
        [
          exact.reviewId,
          approval.act.actorId,
          review.opened_at,
          approval.act.at,
        ],
      );
      if (!inserted.length)
        throw new ConflictException('Review is not available.');
      try {
        await this.audit.recordPriorApproval(
          {
            ...exact,
            submissionId: review.submission_id,
            actorId: approval.act.actorId,
            occurredAt: approval.act.at,
          },
          tx,
        );
      } catch {
        throw new ServiceUnavailableException('Document audit unavailable.');
      }
      return {
        reviewId: exact.reviewId,
        kind: 'approve-prior' as const,
        act: approval.act,
      };
    });
  }
}

/** Future submitter calls this after case/route checks, in the same transaction
 * as its submission, review and evidence inserts. BE-009a owns immutability. */
export async function markExactDocumentSubmitted(
  tx: EntityManager,
  version: ReviewVersion,
): Promise<string> {
  if (!tx.queryRunner?.isTransactionActive)
    throw new Error('Document submission requires an active transaction.');
  const [versionRow]: { submitted_at: string }[] = await tx.query(
    `WITH submitted AS (
       UPDATE document_version v SET submitted_at=clock_timestamp()
       FROM document_project p
       WHERE p.id=v.project_id AND p.case_id=$1 AND p.id=$2 AND v.id=$3
         AND v.edit_revision=$4 AND v.content_sha256=decode($5,'hex') AND v.submitted_at IS NULL
       RETURNING v.submitted_at::text AS submitted_at
     ) SELECT * FROM submitted`,
    [
      version.caseId,
      version.projectId,
      version.id,
      version.editRevision,
      version.sha256,
    ],
  );
  if (!versionRow)
    throw new ConflictException('Version is already submitted or has changed.');
  return versionRow.submitted_at;
}
