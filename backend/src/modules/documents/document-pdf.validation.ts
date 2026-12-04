import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import {
  BadRequestException,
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

/** Candidate adapter. Requires an approved, managed qpdf executable. */
export class QpdfDocumentValidator extends DocumentPdfValidator {
  constructor(private readonly executable: string) {
    super();
    if (!isAbsolute(executable)) throw new Error('Use an absolute qpdf path.');
  }

  async assertStructure(bytes: Buffer): Promise<void> {
    let directory: string | undefined;
    let failure: BadRequestException | ServiceUnavailableException | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), 'trasu-pdf-'));
      const path = join(directory, 'input.pdf');
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
      // Warnings (exit 3) and structures that require recovery are rejected.
      await exec(this.executable, ['--suppress-recovery', '--check', path], {
        timeout: 5_000,
        maxBuffer: 64 * 1024,
        windowsHide: true,
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | { code?: number }).code;
      failure =
        code === 2 || code === 3
          ? new BadRequestException('PDF structure was not accepted.')
          : new ServiceUnavailableException('PDF validation unavailable.');
    }
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(() => {
        failure = new ServiceUnavailableException(
          'PDF validation unavailable.',
        );
      });
    }
    if (failure) throw failure;
  }
}
