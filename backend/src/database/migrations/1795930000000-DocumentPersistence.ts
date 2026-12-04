import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DocumentPersistence1795930000000 implements MigrationInterface {
  async up(tx: QueryRunner): Promise<void> {
    await tx.query(`
      CREATE TABLE document_project (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id uuid NOT NULL REFERENCES case_record(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        CHECK (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]')
      );
      CREATE INDEX ix_document_project_case ON document_project(case_id);
      CREATE FUNCTION enforce_document_project_identity() RETURNS trigger
      LANGUAGE plpgsql AS $project$
      BEGIN
        IF ROW(NEW.id, NEW.case_id) IS DISTINCT FROM ROW(OLD.id, OLD.case_id) THEN
          RAISE EXCEPTION 'Document project identity and case are immutable.' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END
      $project$;
      CREATE TRIGGER enforce_document_project_identity
        BEFORE UPDATE OF id, case_id ON document_project
        FOR EACH ROW EXECUTE FUNCTION enforce_document_project_identity();

      CREATE TABLE document_version (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id uuid NOT NULL REFERENCES document_project(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        version_number integer NOT NULL CHECK (version_number > 0),
        content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760),
        content_sha256 bytea GENERATED ALWAYS AS (sha256(content)) STORED NOT NULL,
        author_id uuid NOT NULL REFERENCES participant(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
        registered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        edit_revision integer NOT NULL DEFAULT 0 CHECK (edit_revision >= 0),
        submitted_at timestamptz CHECK (submitted_at >= registered_at),
        CHECK (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
        CONSTRAINT uq_document_version_project_number UNIQUE (project_id, version_number)
      );

      CREATE FUNCTION enforce_document_version_history() RETURNS trigger
      LANGUAGE plpgsql AS $history$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.edit_revision <> 0 OR NEW.submitted_at IS NOT NULL THEN
            RAISE EXCEPTION 'New document versions must be editable at revision zero.' USING ERRCODE = '23514';
          END IF;
          RETURN NEW;
        END IF;
        IF OLD.submitted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Submitted document versions are immutable.' USING ERRCODE = '23514';
        END IF;
        IF TG_OP = 'DELETE' THEN
          RETURN OLD;
        END IF;
        IF ROW(NEW.id, NEW.project_id, NEW.version_number, NEW.author_id, NEW.registered_at)
           IS DISTINCT FROM ROW(OLD.id, OLD.project_id, OLD.version_number, OLD.author_id, OLD.registered_at) THEN
          RAISE EXCEPTION 'Document version identity and registration are immutable.' USING ERRCODE = '23514';
        END IF;
        IF NEW.content IS DISTINCT FROM OLD.content THEN
          IF NEW.submitted_at IS NOT NULL OR NEW.edit_revision <> OLD.edit_revision + 1 THEN
            RAISE EXCEPTION 'Edit content in a separate revision before submission.' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.edit_revision <> OLD.edit_revision THEN
          RAISE EXCEPTION 'A revision increment requires a content change.' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END
      $history$;
      CREATE TRIGGER enforce_document_version_history
        BEFORE INSERT OR UPDATE OR DELETE ON document_version
        FOR EACH ROW EXECUTE FUNCTION enforce_document_version_history();
    `);
  }

  async down(tx: QueryRunner): Promise<void> {
    await tx.query(`
      DO $rollback$
      BEGIN
        LOCK TABLE document_project, document_version IN ACCESS EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM document_version)
           OR EXISTS (SELECT 1 FROM document_project) THEN
          RAISE EXCEPTION 'Cannot revert while document projects or versions exist.';
        END IF;
        DROP TABLE document_version;
        DROP TABLE document_project;
        DROP FUNCTION enforce_document_version_history();
        DROP FUNCTION enforce_document_project_identity();
      END
      $rollback$;
    `);
  }
}
