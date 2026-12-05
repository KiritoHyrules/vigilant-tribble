import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import source from '../src/database/data-source';
import { DocumentAccessService } from '../src/modules/documents/document-access.service';
import { DocumentPersistenceService } from '../src/modules/documents/document-persistence.service';
import { QpdfDocumentValidator } from '../src/modules/documents/document-pdf.validation';

const maxPdfBytes = 10_485_760;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest();

// The portable path verifies PostgreSQL independently from the optional parser binary.
const portableValidator = { assertStructure: () => Promise.resolve() };
const fixtureValidator = process.env.TRASU_TEST_QPDF_PATH
  ? new QpdfDocumentValidator(process.env.TRASU_TEST_QPDF_PATH)
  : portableValidator;

function pdfFixture(label: string, size?: number): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>',
  ];
  let body = `%PDF-1.7\r\n%\xE2\xE3\xCF\xD3\r\n% ${label}\r\n`;
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = `xref\n0 4\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n`;
  const footer = (offset: number) =>
    `${xref}${String(offset).padStart(10, '0')}\n%%EOF\n`;
  const unpaddedSize = body.length + footer(body.length).length;
  const padding = (size ?? unpaddedSize) - unpaddedSize;
  const line = ' '.repeat(127) + '\n';
  body += line.repeat(Math.floor(padding / line.length));
  const remainder = padding % line.length;
  if (remainder > 0) body += ' '.repeat(remainder - 1) + '\n';
  return Buffer.from(body + footer(body.length), 'latin1');
}

describe('Document persistence schema (PostgreSQL)', () => {
  async function documentFixture(validator = fixtureValidator) {
    const service = new DocumentPersistenceService(source, validator);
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

  it('requires structural validation after the PDF envelope checks', async () => {
    const { actor, caseId } = await documentFixture();
    const rejectStructure = jest
      .fn()
      .mockRejectedValue(
        new BadRequestException('Fixture: missing cross-reference.'),
      );
    const verifier = process.env.TRASU_TEST_QPDF_PATH
      ? fixtureValidator
      : { assertStructure: rejectStructure };
    const service = new DocumentPersistenceService(source, verifier);
    const fakePdf = Buffer.from('%PDF-1.7\nAn envelope is not a PDF.\n%%EOF\n');
    await expect(
      service.createInitial(caseId, actor, fakePdf),
    ).rejects.toMatchObject({ status: 400 });
    if (!process.env.TRASU_TEST_QPDF_PATH) {
      expect(rejectStructure).toHaveBeenCalledWith(fakePdf);
    }
    await expect(
      source.query('SELECT id FROM document_project WHERE case_id=$1', [
        caseId,
      ]),
    ).resolves.toEqual([]);
  });

  it('blocks denied reads and rolls back the initial registration if the evidence write fails', async () => {
    const { service, actor, caseId, otherCaseId } = await documentFixture();
    const authority = { id: actor, roles: [] };
    const recordSuccess = jest
      .fn()
      .mockRejectedValue(new Error('Fixture audit failure'));
    const access = new DocumentAccessService(source, service, {
      authorize: (_actor, request) =>
        request.caseId === caseId
          ? Promise.resolve()
          : Promise.reject(new NotFoundException()),
      recordSuccess,
    });
    const version = await service.createInitial(
      caseId,
      actor,
      pdfFixture('fixture'),
    );
    await expect(
      access.read(authority, otherCaseId, version.project_id, version.id),
    ).rejects.toMatchObject({ status: 404 });
    expect(recordSuccess).not.toHaveBeenCalled();
    await expect(
      access.read(authority, caseId, version.project_id, version.id),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      access.create(authority, caseId, pdfFixture('not committed')),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      source.query('SELECT id FROM document_project WHERE case_id=$1', [
        caseId,
      ]),
    ).resolves.toEqual([{ id: version.project_id }]);
  });

  it('preserves the case associated with a submitted version', async () => {
    const { service, actor, caseId, otherCaseId } = await documentFixture();
    const version = await service.createInitial(
      caseId,
      actor,
      pdfFixture('original'),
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

  it('rejects unscoped and crossed case, project and version references', async () => {
    const { service, actor, caseId, otherCaseId } = await documentFixture();
    const first = await service.createInitial(caseId, actor, pdfFixture('one'));
    const second = await service.createInitial(
      otherCaseId,
      actor,
      pdfFixture('two'),
    );

    await expect(
      service.readExact('', first.project_id, first.id),
    ).resolves.toBeNull();
    await expect(
      service.readExact(otherCaseId, first.project_id, first.id),
    ).resolves.toBeNull();
    await expect(
      service.readExact(caseId, first.project_id, second.id),
    ).resolves.toBeNull();

    const recordSuccess = jest.fn().mockResolvedValue(undefined);
    const access = new DocumentAccessService(source, service, {
      authorize: () => Promise.resolve(),
      recordSuccess,
    });
    await expect(
      access.read(
        { id: actor, roles: [] },
        caseId,
        second.project_id,
        second.id,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(recordSuccess).not.toHaveBeenCalled();
  });

  it('persists and hashes the validated byte snapshot for create and edit', async () => {
    const { service, actor, caseId } = await documentFixture();
    const initial = pdfFixture('original');
    const expectedInitial = Buffer.from(initial);
    const creating = service.createInitial(caseId, actor, initial);
    initial[0] = 0;
    const created = await creating;
    expect(created).toMatchObject({
      content: expectedInitial,
      content_sha256: sha256(expectedInitial),
    });
    const replacement = pdfFixture('replacement');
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
      service.readExact(caseId, created.project_id, created.id),
    ).resolves.toMatchObject({
      content: expectedReplacement,
      content_sha256: sha256(expectedReplacement),
      edit_revision: 1,
    });
  });

  it('registers the project and first version atomically and retrieves only the exact version', async () => {
    const service = new DocumentPersistenceService(source, fixtureValidator);
    const actor = randomUUID();
    const caseId = randomUUID();
    const pdf = pdfFixture('synthetic specimen');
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
      service.readExact(caseId, created.project_id, created.id),
    ).resolves.toEqual({
      ...created,
      content: pdf,
      content_sha256: sha256(pdf),
      submitted_at: null,
    });
    await expect(
      service.readExact(caseId, created.project_id, randomUUID()),
    ).resolves.toBeNull();
    await expect(
      service.readExact(caseId, randomUUID(), created.id),
    ).resolves.toBeNull();
  });

  it('persists only the winning bytes and hash from concurrent edits', async () => {
    // Both edits must reach the row lock; qpdf saturation is tested separately.
    const { service, actor, caseId } = await documentFixture(portableValidator);
    const created = await service.createInitial(
      caseId,
      actor,
      pdfFixture('initial'),
    );
    const candidates = [pdfFixture('first edit'), pdfFixture('second edit')];
    const { edits } = await source.transaction(async (tx) => {
      const [{ pid }]: { pid: number }[] = await tx.query(
        'SELECT pg_backend_pid() AS pid FROM document_version WHERE id=$1 FOR UPDATE',
        [created.id],
      );
      const edits = Promise.allSettled(
        candidates.map((pdf) =>
          service.edit(
            created.project_id,
            created.id,
            created.edit_revision,
            pdf,
          ),
        ),
      );
      // Release the row only after both independent edits are waiting on it.
      const deadline = performance.now() + 10_000;
      while (performance.now() < deadline) {
        const [{ count }]: { count: number }[] = await source.query(
          `WITH RECURSIVE blocked(pid) AS (
             SELECT $1::int
             UNION
             SELECT a.pid FROM pg_stat_activity a
             JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
             WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
           ) SELECT count(*)::int - 1 AS count FROM blocked`,
          [pid],
        );
        if (count === candidates.length) return { edits };
        await delay(20);
      }
      throw new Error('Both edits did not reach the PostgreSQL row lock.');
    });
    const results = await edits;
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(results[1 - winner]).toMatchObject({
      status: 'rejected',
      reason: { status: 409 },
    });
    await expect(
      service.readExact(caseId, created.project_id, created.id),
    ).resolves.toEqual({
      ...created,
      content: candidates[winner],
      content_sha256: sha256(candidates[winner]),
      edit_revision: 1,
    });
  }, 30_000);

  it('accepts exactly 10 MiB and rejects empty or oversized content without writes', async () => {
    const { service, actor, caseId } = await documentFixture();
    const max = pdfFixture('maximum', maxPdfBytes);
    const oversized = pdfFixture('oversized', maxPdfBytes + 1);
    expect(max.length).toBe(maxPdfBytes);
    expect(oversized.length).toBe(maxPdfBytes + 1);
    const invalid = [Buffer.alloc(0), oversized];
    for (const pdf of invalid) {
      await expect(
        service.createInitial(caseId, actor, pdf),
      ).rejects.toMatchObject({ status: 400 });
    }
    await expect(
      source.query('SELECT id FROM document_project WHERE case_id=$1', [
        caseId,
      ]),
    ).resolves.toEqual([]);

    const created = await service.createInitial(caseId, actor, max);
    for (const pdf of invalid) {
      await expect(
        service.edit(created.project_id, created.id, 0, pdf),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        source.query(
          'UPDATE document_version SET content=$2, edit_revision=1 WHERE id=$1',
          [created.id, pdf],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    }
    const reread = await service.readExact(
      caseId,
      created.project_id,
      created.id,
    );
    expect(reread?.edit_revision).toBe(0);
    expect(reread?.content.equals(max)).toBe(true);
    expect(reread?.content_sha256).toEqual(sha256(max));
  }, 30_000);

  it('preserves exact bytes and rejects stale revisions or changes after submission', async () => {
    const actor = randomUUID();
    const caseId = randomUUID();
    const project = randomUUID();
    const version = randomUUID();
    const pdf = pdfFixture('synthetic specimen');
    const changed = pdfFixture('synthetic edit');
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
          content_sha256: sha256(pdf),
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
      { content_sha256: sha256(changed) },
    ]);
    await source.query(
      'UPDATE document_version SET submitted_at=clock_timestamp() WHERE id=$1',
      [version],
    );
    await expect(edit(1)).resolves.toEqual([]);
    const service = new DocumentPersistenceService(source, fixtureValidator);
    const submitted = await service.readExact(caseId, project, version);
    expect(submitted?.submitted_at).toBeInstanceOf(Date);
    expect(submitted).toMatchObject({
      content: changed,
      content_sha256: sha256(changed),
      edit_revision: 1,
    });
    await expect(service.edit(project, version, 1, pdf)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      source.query(
        'UPDATE document_version SET content=$2, edit_revision=2 WHERE id=$1',
        [version, pdf],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      source.query(
        'UPDATE document_version SET submitted_at=NULL WHERE id=$1',
        [version],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      source.query('DELETE FROM document_version WHERE id=$1', [version]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(service.readExact(caseId, project, version)).resolves.toEqual(
      submitted,
    );
  });
});
