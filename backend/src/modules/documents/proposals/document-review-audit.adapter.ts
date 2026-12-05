import type { EntityManager } from 'typeorm';
import type { AuditService } from '../../audit/audit.service';
import type { DocumentReviewAudit } from '../document-review.ports';

/** P-06 candidate. No provider registration; BE-008 rejects it until coordinated. */
export class DocumentReviewAuditAdapter implements DocumentReviewAudit {
  constructor(
    private readonly audit: Pick<AuditService, 'recordEvent'>,
    private readonly correlationId: string,
  ) {}

  async recordPriorApproval(
    reference: Parameters<DocumentReviewAudit['recordPriorApproval']>[0],
    tx: EntityManager,
  ): Promise<void> {
    // Convert the already persisted decision instant without a JS Date round-trip.
    const [{ occurred_at }]: { occurred_at: string }[] = await tx.query(
      `SELECT to_char($1::timestamptz AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at`,
      [reference.occurredAt],
    );
    await this.audit.recordEvent(tx, {
      emitterCode: 'document_service',
      actorId: reference.actorId,
      caseId: reference.caseId,
      correlationId: this.correlationId,
      action: 'document_review:decide',
      resourceType: 'document_review_decision',
      resourceId: reference.reviewId,
      occurredAt: occurred_at,
      kind: 'success',
      resultCode: 'success',
      afterData: {
        projectId: reference.projectId,
        versionId: reference.id,
        editRevision: String(reference.editRevision),
        sha256: reference.sha256,
        submissionId: reference.submissionId,
        decisionKind: 'approve-prior',
      },
    });
  }
}
