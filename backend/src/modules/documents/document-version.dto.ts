import { BadRequestException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import type { StoredDocumentVersion } from './document-persistence.service';

export class EditDocumentVersionFields {
  @Matches(/^(0|[1-9]\d{0,9})$/)
  expectedRevision!: string;
}

export function documentPdfFromUpload(file?: { buffer: Buffer }): Buffer {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('Missing PDF upload.');
  }
  return file.buffer;
}

export class DocumentVersionResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty()
  versionNumber!: number;

  @ApiProperty({ format: 'date-time' })
  registeredAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: string | null;

  @ApiProperty()
  editRevision!: number;

  @ApiProperty({ pattern: '^[0-9a-f]{64}$' })
  sha256!: string;
}

export class ExactDocumentVersionResponse extends DocumentVersionResponse {
  @ApiProperty({ type: String, format: 'byte' })
  pdfBase64!: string;
}

export function documentVersionResponse(
  version: StoredDocumentVersion,
): DocumentVersionResponse {
  return {
    id: version.id,
    projectId: version.project_id,
    authorId: version.author_id,
    versionNumber: version.version_number,
    registeredAt: version.registered_at.toISOString(),
    submittedAt: version.submitted_at?.toISOString() ?? null,
    editRevision: version.edit_revision,
    sha256: version.content_sha256.toString('hex'),
  };
}
