-- Candidate schema for I1 review; intentionally outside TypeORM discovery.
ALTER TABLE document_version ADD CONSTRAINT uq_document_submitted_snapshot
  UNIQUE (id, edit_revision, content_sha256, submitted_at);

CREATE TABLE document_review_submission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  edit_revision integer NOT NULL,
  content_sha256 bytea NOT NULL,
  submitted_at timestamptz NOT NULL,
  submitted_by uuid NOT NULL REFERENCES participant(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (version_id, edit_revision, content_sha256, submitted_at)
    REFERENCES document_version(id, edit_revision, content_sha256, submitted_at)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX ix_document_submission_version ON document_review_submission(version_id);

CREATE TABLE document_review (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES document_review_submission(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  stage text NOT NULL CHECK (stage IN ('reviewer', 'vocal')),
  assigned_to uuid NOT NULL REFERENCES participant(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL,
  opened_by uuid NOT NULL REFERENCES participant(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE (id, stage, assigned_to, opened_at)
);
CREATE INDEX ix_document_review_submission ON document_review(submission_id);

CREATE TABLE document_review_decision (
  review_id uuid PRIMARY KEY,
  stage text NOT NULL,
  actor_id uuid NOT NULL,
  opened_at timestamptz NOT NULL,
  decided_at timestamptz NOT NULL CHECK (decided_at >= opened_at),
  kind text NOT NULL,
  CONSTRAINT ck_document_decision_kind CHECK (kind = 'approve-prior' AND stage = 'reviewer'),
  FOREIGN KEY (review_id, stage, actor_id, opened_at)
    REFERENCES document_review(id, stage, assigned_to, opened_at)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE FUNCTION reject_document_review_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $history$
BEGIN
  RAISE EXCEPTION 'Document review history is append-only.' USING ERRCODE = '23514';
END
$history$;

CREATE TRIGGER protect_document_submission_history
  BEFORE UPDATE OR DELETE OR TRUNCATE ON document_review_submission
  FOR EACH STATEMENT EXECUTE FUNCTION reject_document_review_history_mutation();
CREATE TRIGGER protect_document_review_history
  BEFORE UPDATE OR DELETE OR TRUNCATE ON document_review
  FOR EACH STATEMENT EXECUTE FUNCTION reject_document_review_history_mutation();
CREATE TRIGGER protect_document_decision_history
  BEFORE UPDATE OR DELETE OR TRUNCATE ON document_review_decision
  FOR EACH STATEMENT EXECUTE FUNCTION reject_document_review_history_mutation();
