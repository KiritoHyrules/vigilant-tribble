import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { DocumentReview, ReviewVersion } from './document-review.rules';
import {
  registerSubsanationTrace,
  type AttentionInput,
  type DocumentChangeEvidence,
} from './document-subsanation.rules';

/** Verify the plan before any future trace write. The caller holds the case lock,
 * loads the authoritative observed result and inserts the candidate draft in tx. */
export async function prepareSubsanationTrace(
  tx: EntityManager,
  observed: Extract<DocumentReview, { status: 'observed' }>,
  successorId: string,
  declared: readonly AttentionInput[],
  evidence: DocumentChangeEvidence,
) {
  if (!tx.queryRunner?.isTransactionActive)
    throw new Error('Subsanation planning requires an active transaction.');

  const source = observed.version;
  const [successor]: ReviewVersion[] = await tx.query(
    `SELECT p.case_id AS "caseId", v.project_id AS "projectId", v.id,
            v.edit_revision AS "editRevision", encode(v.content_sha256, 'hex') AS sha256
     FROM document_version v
     JOIN document_project p ON p.id=v.project_id
     JOIN document_version original ON original.project_id=p.id
     WHERE p.case_id=$1 AND p.id=$2 AND original.id=$3
       AND original.edit_revision=$4 AND original.content_sha256=decode($5,'hex')
       AND original.submitted_at IS NOT NULL
       AND v.id=$6 AND v.submitted_at IS NULL AND v.version_number>original.version_number
     FOR UPDATE OF v`,
    [
      source.caseId,
      source.projectId,
      source.id,
      source.editRevision,
      source.sha256,
      successorId,
    ],
  );
  if (!successor)
    throw new ConflictException('Subsanation snapshots do not match.');
  return registerSubsanationTrace(observed, successor, declared, evidence);
}
