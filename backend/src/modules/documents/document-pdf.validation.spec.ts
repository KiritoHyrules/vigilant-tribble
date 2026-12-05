import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  QpdfDocumentValidator,
  validatedPdfSnapshot,
} from './document-pdf.validation';

jest.mock('node:child_process', () => {
  const actual =
    jest.requireActual<typeof import('node:child_process')>(
      'node:child_process',
    );
  const { promisify } =
    jest.requireActual<typeof import('node:util')>('node:util');
  return {
    ...actual,
    execFile: Object.assign(jest.fn(actual.execFile), {
      [promisify.custom]: jest.fn(promisify(actual.execFile)),
    }),
  };
});

const pdf = (() => {
  let body = '%PDF-1.7\r\n%\xE2\xE3\xCF\xD3\r\n';
  const offsets = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>',
  ].map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return Buffer.from(
    `${body}xref\n0 4\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\r\n`,
    'latin1',
  );
})();

const qpdf = process.env.TRASU_TEST_QPDF_PATH;
const realQpdf = qpdf ? describe : describe.skip;
const exec = jest.mocked(promisify(execFile));
const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

describe('PDF validator operational failures', () => {
  beforeEach(() => exec.mockClear());

  it('returns a sanitized 503 and removes the temporary PDF if the executable is absent', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'trasu-qpdf-missing-'));
    try {
      await expect(
        new QpdfDocumentValidator(
          join(directory, 'missing.exe'),
        ).assertStructure(pdf),
      ).rejects.toMatchObject({
        status: 503,
        message: 'PDF validation unavailable.',
      });
      const input = String(exec.mock.calls[0][1][1]);
      await expect(readFile(input)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('kills a stalled child within the remaining budget and cleans up before returning 503', async () => {
    const actual =
      jest.requireActual<typeof import('node:child_process')>(
        'node:child_process',
      );
    const nativeExec = promisify(actual.execFile);
    let childFailure: unknown;
    exec.mockImplementationOnce(async () => {
      await delay(250);
      throw Object.assign(new Error(), { code: 2 });
    });
    exec.mockImplementationOnce(async (_exe, _args, options) => {
      try {
        return await nativeExec(
          process.execPath,
          ['-e', 'setInterval(() => {}, 1000)'],
          options,
        );
      } catch (error) {
        childFailure = error;
        throw error;
      }
    });
    await expect(
      new QpdfDocumentValidator(process.execPath).assertStructure(pdf),
    ).rejects.toMatchObject({
      status: 503,
      message: 'PDF validation unavailable.',
    });
    const [, args, options] = exec.mock.calls[1];
    expect(args[2]).toBe(exec.mock.calls[0][1][1]);
    expect(options.timeout).toBeLessThanOrEqual(4_760);
    expect(childFailure).toMatchObject({ killed: true });
    await expect(readFile(args[2])).rejects.toMatchObject({ code: 'ENOENT' });
  }, 15_000);

  it('treats the allocation failure observed on Linux as 503 instead of an invalid PDF', async () => {
    exec
      .mockRejectedValueOnce(Object.assign(new Error(), { code: 2 }))
      .mockRejectedValueOnce(
        Object.assign(new Error(), {
          code: 2,
          stderr: 'ERROR: std::bad_alloc\nqpdf: errors detected\n',
        }),
      );
    await expect(
      new QpdfDocumentValidator(process.execPath).assertStructure(pdf),
    ).rejects.toMatchObject({
      status: 503,
      message: 'PDF validation unavailable.',
    });
  });
});

realQpdf('PDF policy with qpdf 12.4.2', () => {
  const run = (...args: string[]) =>
    execFileSync(qpdf!, args, {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 10_000,
    });
  const validator = () => new QpdfDocumentValidator(qpdf!);
  let directory: string;

  beforeAll(() =>
    expect(run('--version').split(/\r?\n/)[0]).toBe('qpdf version 12.4.2'),
  );
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'trasu-qpdf-test-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(['fixture-user', ''])(
    'explicitly rejects encryption with user password %j',
    async (password) => {
      const input = join(directory, 'input.pdf');
      const output = join(directory, 'encrypted.pdf');
      await writeFile(input, pdf);
      run('--encrypt', password, 'fixture-owner', '256', '--', input, output);
      if (!password)
        expect(() =>
          run('--suppress-recovery', '--check', output),
        ).not.toThrow();
      await expect(
        validatedPdfSnapshot(await readFile(output), validator()),
      ).rejects.toMatchObject({
        status: 400,
        message: 'Encrypted PDFs are not accepted.',
      });
    },
    15_000,
  );

  it('rejects a truncation', async () => {
    await expect(
      validatedPdfSnapshot(pdf.subarray(0, -20), validator()),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a PDF that qpdf can recover with warnings', async () => {
    const damaged = Buffer.from(
      pdf.toString('latin1').replace(/startxref\n\d+/, 'startxref\n0'),
      'latin1',
    );
    const input = join(directory, 'recoverable.pdf');
    await writeFile(input, damaged);
    expect(
      spawnSync(qpdf!, ['--check', input], { timeout: 10_000 }).status,
    ).toBe(3);
    await expect(
      validatedPdfSnapshot(damaged, validator()),
    ).rejects.toMatchObject({
      status: 400,
      message: 'PDF structure was not accepted.',
    });
  });

  it('accepts a valid PDF and preserves the original bytes and SHA-256', async () => {
    const input = Buffer.from(pdf);
    const expectedHash = sha256(input);
    const snapshot = await validatedPdfSnapshot(input, validator());
    expect(snapshot).not.toBe(input);
    expect(snapshot).toEqual(pdf);
    expect(input).toEqual(pdf);
    expect(sha256(snapshot)).toBe(expectedHash);
  });
});
