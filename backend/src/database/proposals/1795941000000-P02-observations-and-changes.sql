-- Candidate only. Load after DocumentReviewCore and P03-rounds-and-lineage.sql
-- (dependency order, not numeric order); no TypeORM registration.
ALTER TABLE document_version ADD UNIQUE (id, edit_revision, content_sha256);
ALTER TABLE document_review_submission ADD UNIQUE (id, version_id, edit_revision, content_sha256);

CREATE TABLE document_pdf_anchor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  edit_revision integer NOT NULL,
  content_sha256 bytea NOT NULL,
  extractor_profile text NOT NULL CHECK (btrim(extractor_profile) <> ''),
  page_number integer NOT NULL CHECK (page_number > 0),
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  end_offset integer NOT NULL CHECK (end_offset > start_offset),
  page_sha256 bytea NOT NULL CHECK (octet_length(page_sha256) = 32),
  span_sha256 bytea NOT NULL CHECK (octet_length(span_sha256) = 32),
  UNIQUE (id, version_id, edit_revision, content_sha256),
  FOREIGN KEY (version_id, edit_revision, content_sha256)
    REFERENCES document_version(id, edit_revision, content_sha256) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX ix_document_pdf_anchor_snapshot ON document_pdf_anchor(version_id, edit_revision, content_sha256);

CREATE TABLE document_submission_objective (
  submission_id uuid PRIMARY KEY,
  version_id uuid NOT NULL,
  edit_revision integer NOT NULL,
  content_sha256 bytea NOT NULL,
  anchor_id uuid NOT NULL,
  FOREIGN KEY (submission_id, version_id, edit_revision, content_sha256)
    REFERENCES document_review_submission(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (anchor_id, version_id, edit_revision, content_sha256)
    REFERENCES document_pdf_anchor(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE document_observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  version_id uuid NOT NULL,
  edit_revision integer NOT NULL,
  content_sha256 bytea NOT NULL,
  decision_kind text NOT NULL DEFAULT 'observe' CHECK (decision_kind = 'observe'),
  anchor_id uuid NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  UNIQUE (id, review_id),
  FOREIGN KEY (review_id, decision_kind) REFERENCES document_review_decision(review_id, kind)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (review_id, submission_id) REFERENCES document_review(id, submission_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (submission_id, version_id, edit_revision, content_sha256)
    REFERENCES document_review_submission(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (anchor_id, version_id, edit_revision, content_sha256)
    REFERENCES document_pdf_anchor(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX ix_document_observation_review ON document_observation(review_id);

CREATE TABLE document_observation_aspect (
  observation_id uuid NOT NULL REFERENCES document_observation(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  requirement_text text NOT NULL CHECK (btrim(requirement_text) <> ''),
  PRIMARY KEY (observation_id, id)
);

CREATE TABLE document_subsanation_change (
  successor_version_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  successor_revision integer NOT NULL,
  successor_sha256 bytea NOT NULL,
  source_version_id uuid NOT NULL,
  source_submission_id uuid NOT NULL,
  source_revision integer NOT NULL,
  source_sha256 bytea NOT NULL,
  before_anchor_id uuid NOT NULL,
  after_anchor_id uuid NOT NULL,
  PRIMARY KEY (successor_version_id, id),
  FOREIGN KEY (successor_version_id, source_version_id, successor_revision, successor_sha256, source_submission_id)
    REFERENCES document_subsanation_lineage(successor_version_id, source_version_id, successor_revision,
                                           successor_sha256, source_submission_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_submission_id, source_version_id, source_revision, source_sha256)
    REFERENCES document_review_submission(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (before_anchor_id, source_version_id, source_revision, source_sha256)
    REFERENCES document_pdf_anchor(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (after_anchor_id, successor_version_id, successor_revision, successor_sha256)
    REFERENCES document_pdf_anchor(id, version_id, edit_revision, content_sha256)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE document_subsanation_aspect_scope (
  successor_version_id uuid NOT NULL,
  source_version_id uuid NOT NULL,
  source_review_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  aspect_id uuid NOT NULL,
  origin_review_id uuid NOT NULL,
  inherited_from_version_id uuid,
  PRIMARY KEY (successor_version_id, observation_id, aspect_id),
  CHECK ((inherited_from_version_id IS NULL AND origin_review_id = source_review_id)
      OR (inherited_from_version_id IS NOT NULL AND inherited_from_version_id = source_version_id)),
  FOREIGN KEY (successor_version_id, source_version_id, source_review_id)
    REFERENCES document_subsanation_lineage(successor_version_id, source_version_id, source_review_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (observation_id, origin_review_id) REFERENCES document_observation(id, review_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (observation_id, aspect_id) REFERENCES document_observation_aspect(observation_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (inherited_from_version_id, observation_id, aspect_id)
    REFERENCES document_subsanation_aspect_scope(successor_version_id, observation_id, aspect_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE document_observation_change_aspect (
  successor_version_id uuid NOT NULL,
  change_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  aspect_id uuid NOT NULL,
  PRIMARY KEY (successor_version_id, change_id, observation_id, aspect_id),
  FOREIGN KEY (successor_version_id, change_id)
    REFERENCES document_subsanation_change(successor_version_id, id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (successor_version_id, observation_id, aspect_id)
    REFERENCES document_subsanation_aspect_scope(successor_version_id, observation_id, aspect_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX ix_document_trace_by_observation
  ON document_observation_change_aspect(observation_id, aspect_id, successor_version_id);
CREATE INDEX ix_document_trace_pending_lookup
  ON document_observation_change_aspect(successor_version_id, observation_id, aspect_id);

CREATE VIEW document_subsanation_pending_aspect AS
  SELECT s.successor_version_id, s.observation_id, s.aspect_id, s.origin_review_id
  FROM document_subsanation_aspect_scope s
  WHERE NOT EXISTS (
    SELECT 1 FROM document_observation_change_aspect a
    WHERE (a.successor_version_id, a.observation_id, a.aspect_id) =
          (s.successor_version_id, s.observation_id, s.aspect_id)
  );

DO $protect$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'document_pdf_anchor', 'document_submission_objective', 'document_observation',
    'document_observation_aspect', 'document_subsanation_change',
    'document_subsanation_aspect_scope', 'document_observation_change_aspect'
  ] LOOP
    EXECUTE format('CREATE TRIGGER protect_document_trace_history
      BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT
      EXECUTE FUNCTION reject_document_review_history_mutation()', relation);
  END LOOP;
END
$protect$;
