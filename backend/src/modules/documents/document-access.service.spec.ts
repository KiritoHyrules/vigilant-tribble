import type { DataSource, EntityManager } from 'typeorm';
import { DocumentAccessService } from './document-access.service';
import type { DocumentPersistenceService } from './document-persistence.service';

describe('DocumentAccessService evidence boundary', () => {
  const actor = { id: 'analyst-fixture', roles: [] };
  const tx = {} as EntityManager;
  const version = {
    id: 'version-fixture',
    project_id: 'project-fixture',
    edit_revision: 4,
    content_sha256: Buffer.alloc(32, 0xab),
    content: Buffer.from('synthetic PDF bytes'),
  };

  function fixture() {
    const readExact = jest.fn().mockResolvedValue(version);
    const authorize = jest.fn().mockResolvedValue(undefined);
    const recordSuccess = jest.fn().mockResolvedValue(undefined);
    const committed = jest.fn();
    const db = {
      transaction: async (
        work: (manager: EntityManager) => Promise<unknown>,
      ) => {
        const result = await work(tx);
        committed();
        return result;
      },
    } as unknown as DataSource;
    const service = new DocumentAccessService(
      db,
      { readExact } as unknown as DocumentPersistenceService,
      { authorize, recordSuccess },
    );
    const read = () =>
      service.read(actor, 'case-fixture', version.project_id, version.id);
    return { read, readExact, authorize, recordSuccess, committed };
  }

  it('uses the hash from the selected row in the same transaction without exposing bytes to the evidence port', async () => {
    const { read, readExact, authorize, recordSuccess, committed } = fixture();
    await expect(read()).resolves.toBe(version);
    expect(readExact).toHaveBeenCalledTimes(1);
    expect(readExact).toHaveBeenCalledWith(
      'case-fixture',
      version.project_id,
      version.id,
      tx,
    );
    expect(recordSuccess).toHaveBeenCalledWith(
      actor,
      {
        operation: 'read',
        caseId: 'case-fixture',
        projectId: version.project_id,
        versionId: version.id,
      },
      {
        projectId: version.project_id,
        versionId: version.id,
        editRevision: 4,
        sha256: 'ab'.repeat(32),
      },
      tx,
    );
    expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
      readExact.mock.invocationCallOrder[0],
    );
    expect(recordSuccess.mock.invocationCallOrder[0]).toBeLessThan(
      committed.mock.invocationCallOrder[0],
    );
  });

  it('does not release the selected document or commit if mandatory evidence fails', async () => {
    const { read, recordSuccess, committed } = fixture();
    recordSuccess.mockRejectedValue(new Error('internal audit detail'));

    await expect(read()).rejects.toMatchObject({
      status: 503,
      message: 'Document audit unavailable.',
    });
    expect(committed).not.toHaveBeenCalled();
  });
});
