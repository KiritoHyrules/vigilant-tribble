import { execFile, execFileSync } from 'node:child_process';
import { createHash, scrypt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const qpdf = '/opt/qpdf/bin/qpdf';
const mib = 1024 * 1024;
const exec = promisify(execFile);
const file = (name) => `/lab/${name}.pdf`;

function pdf(pages, targetBytes = 0) {
  const children = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${children.join(' ')}] /Count ${pages} >>`,
    ...children.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>'),
  ];
  let offset = 9;
  const offsets = ['0000000000 65535 f \n'];
  const chunks = objects.map((object, i) => {
    offsets.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
    const chunk = `${i + 1} 0 obj\n${object}\nendobj\n`;
    offset += chunk.length;
    return chunk;
  });
  const footer = (xref) => `xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${String(xref).padStart(10, '0')}\n%%EOF\n`;
  const padding = Math.max(0, targetBytes - offset - footer(offset).length);
  const whitespace = (' '.repeat(127) + '\n').repeat(Math.floor(padding / 128)) + ' '.repeat(padding % 128);
  return `%PDF-1.7\n${chunks.join('')}${whitespace}${footer(offset + padding)}`;
}

async function stage(until, capped, ...args) {
  const limits = capped ? ['/usr/bin/prlimit', '--as=134217728:134217728', '--core=0:0', '--'] : [];
  const seconds = (until - performance.now()) / 1000;
  if (seconds <= 0) return { exit: 'deadline' };
  let result;
  try {
    result = await exec('/usr/bin/time', ['-f', 'maxRSS_KiB=%M', '/usr/bin/timeout', '-s', 'KILL', `${seconds.toFixed(3)}s`, ...limits, qpdf, ...args], { maxBuffer: 64 * 1024 });
  } catch (error) {
    result = error;
  }
  return {
    exit: result.code ?? result.signal ?? 0,
    maxRSS_KiB: Number(result.stderr?.match(/^maxRSS_KiB=(\d+)$/m)?.[1]) || null,
    badAlloc: /^(?:ERROR|qpdf): std::bad_alloc\r?$/m.test(result.stderr ?? ''),
  };
}

async function validate(name, capped = true) {
  const start = performance.now();
  const probe = await stage(start + 5000, capped, '--is-encrypted', file(name));
  const check = probe.exit === 2 && !probe.badAlloc
    ? await stage(start + 5000, capped, '--suppress-recovery', '--check', file(name))
    : null;
  return { name, probe, check, elapsed_ms: Math.round(performance.now() - start) };
}

const mode = process.argv[2];
if (mode === 'prepare') {
  const sample = pdf(1);
  writeFileSync(file('valid'), sample);
  writeFileSync(file('max'), pdf(1, 10 * mib));
  writeFileSync(file('heavy'), pdf(60_000));
  writeFileSync(file('truncated'), sample.slice(0, -20));
  writeFileSync(file('recoverable'), sample.replace(/startxref\n\d+/, 'startxref\n0'));
  for (const [name, password] of [['encrypted', 'fixture-user'], ['empty', '']]) {
    execFileSync(qpdf, ['--encrypt', password, 'fixture-owner', '256', '--', file('valid'), file(name)]);
  }
} else {
  const hash = (name) => createHash('sha256').update(readFileSync(file(name))).digest('hex');
  let result;
  if (mode === 'smoke') {
    const before = hash('valid');
    result = [];
    for (const name of ['valid', 'encrypted', 'empty', 'truncated', 'recoverable']) {
      result.push(await validate(name));
    }
    const recovery = await stage(performance.now() + 5000, true, '--check', file('recoverable'));
    const sameHash = before === hash('valid');
    console.log(JSON.stringify({ sameHash, recovery }));
    if (!sameHash || recovery.exit !== 3 || result[0].check?.exit !== 0 ||
        result[1].probe.exit !== 0 || result[2].probe.exit !== 0 ||
        result[3].check?.exit !== 2 || result[4].check?.exit !== 2) process.exitCode = 1;
  } else if (mode === 'max-auth') {
    const start = performance.now();
    const derive = promisify(scrypt);
    const auth = Promise.all(Array.from({ length: 4 }, async () => {
      await derive('fixture', 'fixture-salt', 32, { N: 32768, r: 8, p: 3, maxmem: 64 * mib });
      return Math.round(performance.now() - start);
    }));
    result = { document: await validate('max'), scrypt_ms: await auth };
  } else if (mode === 'heavy-pair') {
    result = await Promise.all([validate('heavy'), validate('heavy')]);
  } else if (['max', 'heavy', 'heavy-uncapped'].includes(mode)) {
    result = await validate(mode === 'max' ? 'max' : 'heavy', mode !== 'heavy-uncapped');
  } else {
    throw new Error('Unknown lab scenario');
  }
  console.log(JSON.stringify(result));
  for (const name of ['cpu.max', 'memory.max', 'memory.swap.max', 'memory.peak', 'memory.events']) {
    console.log(`${name}: ${readFileSync(`/sys/fs/cgroup/${name}`, 'utf8').trim().replaceAll('\n', ', ')}`);
  }
}
