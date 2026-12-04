import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import {
  DocumentPdfValidator,
  validatedPdfSnapshot,
} from './document-pdf.validation';

export interface StoredDocumentVersion {
  id: string;
  project_id: string;
  version_number: number;
  content: Buffer;
  content_sha256: Buffer;
  author_id: string;
  registered_at: Date;
  edit_revision: number;
  submitted_at: Date | null;
}

/** Internal persistence only. Do not expose without resource grants and audit. */
@Injectable()
export class DocumentPersistenceService {
  constructor(
    private readonly db: DataSource,
    private readonly validator: DocumentPdfValidator,
  ) {}

  async createInitial(
    caseId: string,
    authorId: string,
    pdf: Buffer,
    manager?: EntityManager,
  ): Promise<StoredDocumentVersion> {
    if (manager && !manager.queryRunner?.isTransactionActive) {
      throw new Error(
        'Initial document registration requires an active transaction.',
      );
    }
    const content = await validatedPdfSnapshot(pdf, this.validator);
    const insert = async (tx: EntityManager) => {
      const [{ id }]: { id: string }[] = await tx.query(
        'INSERT INTO document_project(case_id) VALUES ($1) RETURNING id',
        [caseId],
      );
      const [version]: StoredDocumentVersion[] = await tx.query(
        `INSERT INTO document_version(project_id,version_number,content,author_id)
         VALUES ($1,1,$2,$3) RETURNING *`,
        [id, content, authorId],
      );
      return version;
    };
    return manager ? insert(manager) : this.db.transaction(insert);
  }

  async readExact(
    projectId: string,
    versionId: string,
    manager: EntityManager = this.db.manager,
    caseId?: string,
  ): Promise<StoredDocumentVersion | null> {
    const [version]: StoredDocumentVersion[] = await manager.query(
      `SELECT v.* FROM document_version v JOIN document_project p ON p.id=v.project_id
       WHERE v.project_id=$1 AND v.id=$2 AND ($3::uuid IS NULL OR p.case_id=$3)`,
      [projectId, versionId, caseId ?? null],
    );
    return version ?? null;
  }

  async edit(
    projectId: string,
    versionId: string,
    expectedRevision: number,
    pdf: Buffer,
    manager: EntityManager = this.db.manager,
    caseId?: string,
  ): Promise<StoredDocumentVersion> {
    if (
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483647
    ) {
      throw new BadRequestException('Invalid revision.');
    }
    const content = await validatedPdfSnapshot(pdf, this.validator);
    const [version]: StoredDocumentVersion[] = await manager.query(
      `WITH edited AS (
         UPDATE document_version SET content=$4,edit_revision=edit_revision+1
         WHERE project_id=$1 AND id=$2 AND edit_revision=$3
            AND submitted_at IS NULL AND content<>$4
           AND ($5::uuid IS NULL OR project_id IN (SELECT id FROM document_project WHERE case_id=$5))
         RETURNING *
       ) SELECT * FROM edited`,
      [projectId, versionId, expectedRevision, content, caseId ?? null],
    );
    if (!version) throw new ConflictException('Document edit was not applied.');
    return version;
  }
}
