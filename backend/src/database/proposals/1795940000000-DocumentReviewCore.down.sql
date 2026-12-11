-- Proposed down, to be executed in the TypeORM migration transaction.
LOCK TABLE document_version, document_review_submission, document_review,
  document_review_decision IN ACCESS EXCLUSIVE MODE;

DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM document_review_submission)
     OR EXISTS (SELECT 1 FROM document_review)
     OR EXISTS (SELECT 1 FROM document_review_decision) THEN
    RAISE EXCEPTION 'Cannot revert while document review history exists.';
  END IF;
END
$rollback$;

DROP TABLE document_review_decision;
DROP TABLE document_review;
DROP TABLE document_review_submission;
DROP FUNCTION reject_document_review_history_mutation();
ALTER TABLE document_version DROP CONSTRAINT uq_document_submitted_snapshot;
