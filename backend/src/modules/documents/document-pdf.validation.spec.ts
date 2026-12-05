import {
  ChildProcess,
  execFile,
  execFileSync,
  spawnSync,
} from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Logger } from '@nestjs/common';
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

jest.mock('node:fs/promises', () => {
  const actual =
    jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
  return {
    ...actual,
    rm: jest.fn(actual.rm),
    writeFile: jest.fn(actual.writeFile),
  };
});

jest.mock('node:os', () => {
  const actual = jest.requireActual<typeof import('node:os')>('node:os');
  return { ...actual, tmpdir: jest.fn(actual.tmpdir) };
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

const nativeFs =
  jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
const systemTmpdir =
  jest.requireActual<typeof import('node:os')>('node:os').tmpdir;
let sandbox: string;

beforeEach(async () => {
  sandbox = await mkdtemp(join(systemTmpdir(), 'trasu-qpdf-test-'));
  jest.mocked(tmpdir).mockReturnValue(sandbox);
});
afterEach(async () => {
  jest.mocked(tmpdir).mockReset().mockImplementation(systemTmpdir);
  await nativeFs.rm(sandbox, { recursive: true, force: true });
});

function mockExit(code: number, stderr = ''): ReturnType<typeof exec> {
  const child = new ChildProcess();
  queueMicrotask(() => child.emit('close', code, null));
  return Object.assign(
    code === 0
      ? Promise.resolve({ stdout: '', stderr })
      : Promise.reject(Object.assign(new Error(), { code, stderr })),
    { child },
  );
}

const acceptNext = () =>
  exec
    .mockImplementationOnce(() => mockExit(2))
    .mockImplementationOnce(() => mockExit(0));

describe('PDF validator operational failures', () => {
  beforeEach(() => exec.mockClear());

  it('admits one validation across instances and rejects the rest without a queue', async () => {
    const validator = new QpdfDocumentValidator(process.execPath);
    const other = new QpdfDocumentValidator(process.execPath);
    acceptNext();
    const active = validator.assertStructure(pdf);
    try {
      await Promise.all(
        [validator, other, other].map((candidate) =>
          expect(candidate.assertStructure(pdf)).rejects.toMatchObject({
            status: 503,
          }),
        ),
      );
    } finally {
      await active;
    }
    expect(exec).toHaveBeenCalledTimes(2);
    acceptNext();
    await expect(other.assertStructure(pdf)).resolves.toBeUndefined();
  });

  it('keeps the slot and temporary file until close even if execution fails first', async () => {
    const child = new ChildProcess();
    let announceInput!: (path: string) => void;
    const started = new Promise<string>((resolve) => {
      announceInput = resolve;
    });
    exec.mockImplementationOnce((_exe, args) => {
      announceInput(args[1]);
      return Object.assign(
        Promise.reject(new Error('Fixture execution failure')),
        { child },
      );
    });
    const validator = new QpdfDocumentValidator(process.execPath);
    const failure = expect(
      validator.assertStructure(pdf),
    ).rejects.toMatchObject({ status: 503 });
    const input = await started;
    try {
      await expect(readFile(input)).resolves.toEqual(pdf);
      await expect(validator.assertStructure(pdf)).rejects.toMatchObject({
        status: 503,
      });
      expect(exec).toHaveBeenCalledTimes(1);
    } finally {
      child.emit('close', null, 'SIGKILL');
      await failure;
    }
    await expect(readFile(input)).rejects.toMatchObject({ code: 'ENOENT' });
    acceptNext();
    await expect(validator.assertStructure(pdf)).resolves.toBeUndefined();
  });

  it('releases the slot after rejecting a structurally invalid PDF', async () => {
    const validator = new QpdfDocumentValidator(process.execPath);
    exec
      .mockImplementationOnce(() => mockExit(2))
      .mockImplementationOnce(() => mockExit(2));
    await expect(validator.assertStructure(pdf)).rejects.toMatchObject({
      status: 400,
    });
    acceptNext();
    await expect(validator.assertStructure(pdf)).resolves.toBeUndefined();
  });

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
    exec.mockImplementationOnce(() => {
      const child = new ChildProcess();
      const probe = delay(250).then(() => {
        child.emit('close', 2, null);
        throw Object.assign(new Error(), { code: 2 });
      });
      return Object.assign(probe, { child });
    });
    let closed = false;
    exec.mockImplementationOnce((_exe, _args, options) => {
      const execution = nativeExec(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1000)'],
        options,
      );
      execution.child.once('close', () => (closed = true));
      void execution.catch((error: unknown) => {
        childFailure = error;
      });
      return execution;
    });
    const validator = new QpdfDocumentValidator(process.execPath);
    await expect(validator.assertStructure(pdf)).rejects.toMatchObject({
      status: 503,
      message: 'PDF validation unavailable.',
    });
    const [, args, options] = exec.mock.calls[1];
    expect(args[2]).toBe(exec.mock.calls[0][1][1]);
    expect(options.timeout).toBeLessThanOrEqual(4_760);
    expect(childFailure).toMatchObject({ killed: true });
    expect(closed).toBe(true);
    await expect(readFile(args[2])).rejects.toMatchObject({ code: 'ENOENT' });
    acceptNext();
    await expect(validator.assertStructure(pdf)).resolves.toBeUndefined();
  }, 15_000);

  it('treats the allocation failure observed on Linux as 503 instead of an invalid PDF', async () => {
    exec
      .mockImplementationOnce(() => mockExit(2))
      .mockImplementationOnce(() =>
        mockExit(2, 'ERROR: std::bad_alloc\nqpdf: errors detected\n'),
      );
    await expect(
      new QpdfDocumentValidator(process.execPath).assertStructure(pdf),
    ).rejects.toMatchObject({
      status: 503,
      message: 'PDF validation unavailable.',
    });
  });
});

describe('PDF temporary storage', () => {
  it.each([0, 2])(
    'preserves check exit %i and blocks further writes after cleanup fails',
    async (code) => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      try {
        const validator = new QpdfDocumentValidator(process.execPath);
        exec
          .mockImplementationOnce(() => mockExit(2))
          .mockImplementationOnce(() => mockExit(code));
        jest
          .mocked(rm)
          .mockRejectedValueOnce(new Error('Fixture private path and data'));
        const validation = validator.assertStructure(pdf);
        if (code === 0) await expect(validation).resolves.toBeUndefined();
        else await expect(validation).rejects.toMatchObject({ status: 400 });
        expect(warn.mock.calls).toEqual([
          ['PDF temporary storage cleanup failed; slot unavailable.'],
        ]);

        const entries = await readdir(sandbox);
        expect(entries).toHaveLength(1);
        const occupied = join(sandbox, entries[0]);
        const next = new QpdfDocumentValidator(process.execPath);
        for (let i = 0; i < 3; i++) {
          await expect(
            next.assertStructure(Buffer.from('different fictitious content')),
          ).rejects.toMatchObject({ status: 503 });
        }
        expect(await readdir(sandbox)).toEqual(entries);
        expect(await readdir(occupied)).toEqual(['input.pdf']);
        expect(await readFile(join(occupied, 'input.pdf'))).toEqual(pdf);

        await nativeFs.rm(occupied, { recursive: true });
        acceptNext();
        await expect(next.assertStructure(pdf)).resolves.toBeUndefined();
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('cleans a partial write and admits the next validation', async () => {
    jest.mocked(writeFile).mockImplementationOnce(async (path) => {
      await nativeFs.writeFile(path, 'partial fixture');
      throw new Error('Fixture write failure');
    });
    const validator = new QpdfDocumentValidator(process.execPath);
    await expect(validator.assertStructure(pdf)).rejects.toMatchObject({
      status: 503,
    });
    expect(await readdir(sandbox)).toEqual([]);
    acceptNext();
    await expect(validator.assertStructure(pdf)).resolves.toBeUndefined();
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
