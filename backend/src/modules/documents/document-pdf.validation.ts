import { execFile, type ExecFileException } from 'node:child_process';
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export const maxDocumentPdfBytes = 10_485_760;

export abstract class DocumentPdfValidator {
  abstract assertStructure(bytes: Buffer): Promise<void>;
}

export async function validatedPdfSnapshot(
  input: Buffer,
  validator: DocumentPdfValidator,
): Promise<Buffer> {
  if (
    input.length === 0 ||
    input.length > maxDocumentPdfBytes ||
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(
      input.subarray(0, 12).toString('latin1'),
    ) ||
    !/%%EOF[\t\n\f\r ]*$/.test(input.subarray(-1024).toString('latin1'))
  ) {
    throw new BadRequestException('Expected a PDF within the 10 MiB limit.');
  }
  const bytes = Buffer.from(input);
  await validator.assertStructure(Buffer.from(bytes));
  return bytes;
}

const exec = promisify(execFile);
const logger = new Logger('QpdfDocumentValidator');
let validationInProgress = false;
const unavailable = () =>
  new ServiceUnavailableException('PDF validation unavailable.');

async function qpdfExit(
  executable: string,
  args: string[],
  deadline: number,
): Promise<number> {
  const remaining = Math.floor(deadline - performance.now());
  if (remaining <= 0) throw unavailable();

  let exit = 0;
  try {
    const execution = exec(executable, args, {
      env: { LC_ALL: 'C', SystemRoot: process.env.SystemRoot },
      timeout: remaining,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
      windowsHide: true,
    });
    // The exec callback can fail early (e.g. if killing the child throws).
    // Do not clean up the file or release the slot until the child has closed.
    const closed = new Promise<void>((resolve) => {
      execution.child.once('close', () => resolve());
    });
    await execution.finally(() => closed);
  } catch (error) {
    const { code, killed, signal, stderr } = error as ExecFileException & {
      stderr?: string;
    };
    if (
      typeof code !== 'number' ||
      killed ||
      signal ||
      /^(?:ERROR|qpdf): std::bad_alloc\r?$/m.test(stderr ?? '')
    ) {
      throw unavailable();
    }
    exit = code;
  }
  if (performance.now() >= deadline) throw unavailable();
  return exit;
}

/** Candidate adapter. Requires an approved, managed qpdf executable. */
export class QpdfDocumentValidator extends DocumentPdfValidator {
  constructor(private readonly executable: string) {
    super();
    if (!isAbsolute(executable)) throw new Error('Use an absolute qpdf path.');
  }

  async assertStructure(bytes: Buffer): Promise<void> {
    if (bytes.length === 0 || bytes.length > maxDocumentPdfBytes) {
      throw new BadRequestException('Expected a PDF within the 10 MiB limit.');
    }
    if (validationInProgress) throw unavailable();
    validationInProgress = true;
    try {
      // An existing slot may belong to another process or a failed cleanup.
      // Exclusive mkdir fails closed in both cases, including after a restart.
      const directory = join(tmpdir(), 'trasu-qpdf-validation');
      const path = join(directory, 'input.pdf');
      await mkdir(directory, { mode: 0o700 });
      try {
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
        const deadline = performance.now() + 5_000;
        const encryption = await qpdfExit(
          this.executable,
          ['--is-encrypted', path],
          deadline,
        );
        if (encryption === 0) {
          throw new BadRequestException('Encrypted PDFs are not accepted.');
        }
        // Exit 2 can also mean that qpdf could not read the file. Never accept on it.
        if (encryption !== 2) throw unavailable();

        const structure = await qpdfExit(
          this.executable,
          ['--suppress-recovery', '--check', path],
          deadline,
        );
        if (structure === 2 || structure === 3) {
          throw new BadRequestException('PDF structure was not accepted.');
        }
        if (structure !== 0) throw unavailable();
      } finally {
        try {
          await rm(path, { force: true });
          await rmdir(directory);
        } catch {
          logger.warn(
            'PDF temporary storage cleanup failed; slot unavailable.',
          );
        }
      }
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw unavailable();
    } finally {
      validationInProgress = false;
    }
  }
}
