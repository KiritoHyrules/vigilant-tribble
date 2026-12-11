-- Candidate only. Review with I1/I3; depends on BE-009a and DocumentReviewCore.
-- Load before P02 in a disposable test transaction. No TypeORM registration.
ALTER TABLE document_version ADD UNIQUE
  (id, project_id, version_number, edit_revision, content_sha256);
ALTER TABLE document_version ADD UNIQUE (id, project_id, version_number);
ALTER TABLE document_review_submission ADD UNIQUE (version_id), ADD UNIQUE (id, version_id);
ALTER TABLE document_review ADD UNIQUE (submission_id, stage), ADD UNIQUE (id, submission_id);
ALTER TABLE document_review_decision
  DROP CONSTRAINT ck_document_decision_kind,
  ADD CONSTRAINT ck_document_decision_kind CHECK (
    (kind = 'approve-prior' AND stage = 'reviewer') OR kind = 'observe'
  ),
  ADD UNIQUE (review_id, kind);

CREATE TABLE document_subsanation_lineage (
  successor_version_id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  successor_number integer NOT NULL,
  successor_revision integer NOT NULL CHECK (successor_revision = 0),
  successor_sha256 bytea NOT NULL,
  source_version_id uuid NOT NULL UNIQUE,
  source_number integer NOT NULL,
  source_submission_id uuid NOT NULL,
  source_review_id uuid NOT NULL,
  source_decision_kind text NOT NULL DEFAULT 'observe' CHECK (source_decision_kind = 'observe'),
  CHECK (successor_version_id <> source_version_id),
  CHECK (successor_number::bigint = source_number::bigint + 1),
  UNIQUE (successor_version_id, source_version_id, source_review_id),
  UNIQUE (successor_version_id, source_version_id, successor_revision, successor_sha256, source_submission_id),
  FOREIGN KEY (successor_version_id, project_id, successor_number, successor_revision, successor_sha256)
    REFERENCES document_version(id, project_id, version_number, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_version_id, project_id, source_number)
    REFERENCES document_version(id, project_id, version_number) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_submission_id, source_version_id)
    REFERENCES document_review_submission(id, version_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_review_id, source_submission_id)
    REFERENCES document_review(id, submission_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_review_id, source_decision_kind)
    REFERENCES document_review_decision(review_id, kind) ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TRIGGER protect_document_lineage
  BEFORE UPDATE OR DELETE OR TRUNCATE ON document_subsanation_lineage
  FOR EACH STATEMENT EXECUTE FUNCTION reject_document_review_history_mutation();
