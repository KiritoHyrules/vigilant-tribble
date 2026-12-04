import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

interface StoredDocumentVersion {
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

function validatedPdfSnapshot(input: Buffer): Buffer {
  if (input.length > 10 * 1024 * 1024) {
    throw new BadRequestException('Expected a PDF within the 10 MiB limit.');
  }
  const bytes = Buffer.from(input);
  if (
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(
      bytes.subarray(0, 12).toString('latin1'),
    ) ||
    !/%%EOF[\t\n\f\r ]*$/.test(bytes.subarray(-1024).toString('latin1'))
  ) {
    throw new BadRequestException('Expected a PDF within the 10 MiB limit.');
  }
  return bytes;
}

/** Internal persistence only. Do not expose without resource grants and audit. */
@Injectable()
export class DocumentPersistenceService {
  constructor(private readonly db: DataSource) {}

  async createInitial(
    caseId: string,
    authorId: string,
    pdf: Buffer,
  ): Promise<StoredDocumentVersion> {
    const content = validatedPdfSnapshot(pdf);
    return this.db.transaction(async (tx) => {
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
    });
  }

  async readExact(
    projectId: string,
    versionId: string,
  ): Promise<StoredDocumentVersion | null> {
    const [version]: StoredDocumentVersion[] = await this.db.query(
      'SELECT * FROM document_version WHERE project_id=$1 AND id=$2',
      [projectId, versionId],
    );
    return version ?? null;
  }

  async edit(
    projectId: string,
    versionId: string,
    expectedRevision: number,
    pdf: Buffer,
  ): Promise<StoredDocumentVersion> {
    if (
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483647
    ) {
      throw new BadRequestException('Invalid revision.');
    }
    const content = validatedPdfSnapshot(pdf);
    const [version]: StoredDocumentVersion[] = await this.db.query(
      `WITH edited AS (
         UPDATE document_version SET content=$4,edit_revision=edit_revision+1
         WHERE project_id=$1 AND id=$2 AND edit_revision=$3
           AND submitted_at IS NULL AND content<>$4
         RETURNING *
       ) SELECT * FROM edited`,
      [projectId, versionId, expectedRevision, content],
    );
    if (!version) throw new ConflictException('Document edit was not applied.');
    return version;
  }
}
