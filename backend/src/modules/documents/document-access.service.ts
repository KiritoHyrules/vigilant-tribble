import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { CurrentActor } from '../../common/security/current-actor';
import {
  DocumentPersistenceService,
  type StoredDocumentVersion,
} from './document-persistence.service';

export type DocumentVersionRequest = { caseId: string } & (
  | { operation: 'create' }
  | { operation: 'read' | 'edit'; projectId: string; versionId: string }
);

type DocumentVersionEvidence = Readonly<{
  projectId: string;
  versionId: string;
  editRevision: number;
  sha256: string;
}>;

/** No production implementation until P-05/P-06 are ratified. */
export abstract class DocumentAccessGate {
  /** Resolve, lock/revalidate as applicable, and authorize the exact resource. */
  abstract authorize(
    actor: CurrentActor,
    request: DocumentVersionRequest,
    tx: EntityManager,
  ): Promise<void>;
  /** Await durable evidence using this transaction; never include PDF bytes. */
  abstract recordSuccess(
    actor: CurrentActor,
    request: DocumentVersionRequest,
    reference: DocumentVersionEvidence,
    tx: EntityManager,
  ): Promise<void>;
}

@Injectable()
export class DocumentAccessService {
  constructor(
    private readonly db: DataSource,
    private readonly documents: DocumentPersistenceService,
    private readonly gate: DocumentAccessGate,
  ) {}

  create(actor: CurrentActor, caseId: string, pdf: Buffer) {
    return this.execute(actor, { operation: 'create', caseId }, (tx) =>
      this.documents.createInitial(caseId, actor.id, pdf, tx),
    );
  }

  read(
    actor: CurrentActor,
    caseId: string,
    projectId: string,
    versionId: string,
  ) {
    return this.execute(
      actor,
      { operation: 'read', caseId, projectId, versionId },
      (tx) => this.documents.readExact(caseId, projectId, versionId, tx),
    );
  }

  edit(
    actor: CurrentActor,
    caseId: string,
    projectId: string,
    versionId: string,
    revision: number,
    pdf: Buffer,
  ) {
    return this.execute(
      actor,
      { operation: 'edit', caseId, projectId, versionId },
      (tx) =>
        this.documents.edit(projectId, versionId, revision, pdf, tx, caseId),
    );
  }

  private execute(
    actor: CurrentActor,
    request: DocumentVersionRequest,
    work: (tx: EntityManager) => Promise<StoredDocumentVersion | null>,
  ) {
    return this.db.transaction(async (tx) => {
      await this.gate.authorize(actor, request, tx);
      const version = await work(tx);
      if (!version) throw new NotFoundException();
      try {
        await this.gate.recordSuccess(
          actor,
          request,
          {
            projectId: version.project_id,
            versionId: version.id,
            editRevision: version.edit_revision,
            sha256: version.content_sha256.toString('hex'),
          },
          tx,
        );
      } catch {
        throw new ServiceUnavailableException('Document audit unavailable.');
      }
      return version;
    });
  }
}
