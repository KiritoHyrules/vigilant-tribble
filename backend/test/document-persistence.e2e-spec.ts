import { createHash, randomUUID } from 'node:crypto';
import source from '../src/database/data-source';
import { DocumentPersistenceService } from '../src/modules/documents/document-persistence.service';

describe('Document persistence schema (PostgreSQL)', () => {
  async function documentFixture() {
    const service = new DocumentPersistenceService(source);
    const actor = randomUUID();
    const caseId = randomUUID();
    const otherCaseId = randomUUID();
    await source.query('INSERT INTO case_record(id) VALUES ($1),($2)', [
      caseId,
      otherCaseId,
    ]);
    await source.query(
      "INSERT INTO participant(id,display_name) VALUES ($1,'Fixture')",
      [actor],
    );
    return { service, actor, caseId, otherCaseId };
  }

  beforeAll(async () => {
    await source.initialize();
  }, 30_000);
  afterAll(async () => {
    if (source.isInitialized) await source.destroy();
  });

  it('preserves the case associated with a submitted version', async () => {
    const { service, actor, caseId, otherCaseId } = await documentFixture();
    const version = await service.createInitial(
      caseId,
      actor,
      Buffer.from('%PDF-1.7\n% original\n%%EOF\n'),
    );
    await source.query(
      'UPDATE document_version SET submitted_at=clock_timestamp() WHERE id=$1',
      [version.id],
    );
    await expect(
      source.query('UPDATE document_project SET case_id=$2 WHERE id=$1', [
        version.project_id,
        otherCaseId,
      ]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      source.query(
        `SELECT p.case_id FROM document_version v
       JOIN document_project p ON p.id=v.project_id WHERE v.id=$1`,
        [version.id],
      ),
    ).resolves.toEqual([{ case_id: caseId }]);
  });

  it('persists and hashes the validated byte snapshot for create and edit', async () => {
    const { service, actor, caseId } = await documentFixture();
    const initial = Buffer.from('%PDF-1.7\n% original\n%%EOF\n');
    const expectedInitial = Buffer.from(initial);
    const creating = service.createInitial(caseId, actor, initial);
    initial[0] = 0;
    const created = await creating;
    expect(created).toMatchObject({
      content: expectedInitial,
      content_sha256: createHash('sha256').update(expectedInitial).digest(),
    });
    const replacement = Buffer.from('%PDF-1.7\n% replacement\n%%EOF\n');
    const expectedReplacement = Buffer.from(replacement);
    const editing = service.edit(
      created.project_id,
      created.id,
      0,
      replacement,
    );
    replacement[0] = 0;
    await editing;
    await expect(
      service.readExact(created.project_id, created.id),
    ).resolves.toMatchObject({
      content: expectedReplacement,
      content_sha256: createHash('sha256').update(expectedReplacement).digest(),
      edit_revision: 1,
    });
  });

  it('registers the project and first version atomically and retrieves only the exact version', async () => {
    const service = new DocumentPersistenceService(source);
    const actor = randomUUID();
    const caseId = randomUUID();
    const pdf = Buffer.from('%PDF-1.7\n% synthetic specimen\n%%EOF\n');
    await source.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
    await expect(
      service.createInitial(caseId, actor, pdf),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      source.query('SELECT id FROM document_project WHERE case_id=$1', [
        caseId,
      ]),
    ).resolves.toEqual([]);
    await source.query(
      `INSERT INTO participant(id,display_name) VALUES ($1,'Document owner')`,
      [actor],
    );
    await expect(
      service.createInitial(caseId, actor, Buffer.from('Not a PDF')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      source.query('SELECT id FROM document_project WHERE case_id=$1', [
        caseId,
      ]),
    ).resolves.toEqual([]);
    const created = await service.createInitial(caseId, actor, pdf);
    expect(created).toMatchObject({
      author_id: actor,
      version_number: 1,
      edit_revision: 0,
    });
    await expect(
      service.readExact(created.project_id, created.id),
    ).resolves.toMatchObject({ content: pdf });
    await expect(
      service.readExact(created.project_id, randomUUID()),
    ).resolves.toBeNull();
    await expect(
      service.readExact(randomUUID(), created.id),
    ).resolves.toBeNull();
  });

  it('admits only one edit at the expected revision', async () => {
    const service = new DocumentPersistenceService(source);
    const actor = randomUUID();
    const caseId = randomUUID();
    await source.query(
      `INSERT INTO participant(id,display_name) VALUES ($1,'Edit owner')`,
      [actor],
    );
    await source.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
    const pdf = (line: string) => Buffer.from(`%PDF-1.7\n% ${line}\n%%EOF\n`);
    const created = await service.createInitial(caseId, actor, pdf('initial'));
    const results = await Promise.allSettled([
      service.edit(created.project_id, created.id, 0, pdf('first edit')),
      service.edit(created.project_id, created.id, 0, pdf('second edit')),
    ]);
    const success = results.filter((result) => result.status === 'fulfilled');
    const denied = results.filter((result) => result.status === 'rejected');
    expect(success).toHaveLength(1);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({ reason: { status: 409 } });
    await expect(
      service.readExact(created.project_id, created.id),
    ).resolves.toMatchObject({ edit_revision: 1 });
  });

  it('preserves exact bytes and rejects stale revisions or changes after submission', async () => {
    const actor = randomUUID();
    const caseId = randomUUID();
    const project = randomUUID();
    const version = randomUUID();
    const pdf = Buffer.from('%PDF-1.7\n% synthetic specimen\n%%EOF\n');
    const changed = Buffer.from('%PDF-1.7\n% synthetic edit\n%%EOF\n');
    await source.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO participant(id,display_name) VALUES ($1,'Document fixture')`,
        [actor],
      );
      await tx.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
      await tx.query(
        'INSERT INTO document_project(id,case_id) VALUES ($1,$2)',
        [project, caseId],
      );
      const rows: unknown = await tx.query(
        `INSERT INTO document_version(id,project_id,version_number,content,author_id)
         VALUES ($1,$2,1,$3,$4) RETURNING content,content_sha256,edit_revision`,
        [version, project, pdf, actor],
      );
      expect(rows).toEqual([
        {
          content: pdf,
          content_sha256: createHash('sha256').update(pdf).digest(),
          edit_revision: 0,
        },
      ]);
    });

    const edit = (revision: number) =>
      source.query(
        `WITH edited AS (
           UPDATE document_version SET content=$2,edit_revision=edit_revision+1
           WHERE id=$1 AND edit_revision=$3 AND submitted_at IS NULL RETURNING content_sha256
         ) SELECT * FROM edited`,
        [version, changed, revision],
      );
    await expect(edit(1)).resolves.toEqual([]);
    await expect(edit(0)).resolves.toEqual([
      { content_sha256: createHash('sha256').update(changed).digest() },
    ]);
    await source.query(
      'UPDATE document_version SET submitted_at=clock_timestamp() WHERE id=$1',
      [version],
    );
    await expect(edit(1)).resolves.toEqual([]);
    await expect(
      source.query(
        'UPDATE document_version SET submitted_at=NULL WHERE id=$1',
        [version],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      source.query('DELETE FROM document_version WHERE id=$1', [version]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      source.query(
        'SELECT content,edit_revision FROM document_version WHERE id=$1',
        [version],
      ),
    ).resolves.toEqual([{ content: changed, edit_revision: 1 }]);
  });
});
