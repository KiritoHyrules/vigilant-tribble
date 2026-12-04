import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import dataSource from '../data-source';
import { hashPassword } from '../../modules/auth/password';
import { roleLabels } from '../../modules/auth/identity.entity';

type AccountInput = {
  login: string;
  displayName: string;
  password: string;
  role: string;
};

const loginPattern = /^[a-z0-9][a-z0-9._-]{2,63}$/;

function readAccounts(path: string): AccountInput[] {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const accounts = (parsed as { accounts?: unknown }).accounts;
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error('Account file must contain a non-empty "accounts" array.');
  }
  return accounts.map((entry: unknown) => {
    const value = entry as Partial<AccountInput>;
    if (
      typeof value.login !== 'string' ||
      !loginPattern.test(value.login) ||
      typeof value.displayName !== 'string' ||
      value.displayName.length === 0 ||
      value.displayName.length > 120 ||
      typeof value.password !== 'string' ||
      value.password.length < 15 ||
      Buffer.byteLength(value.password) > 512 ||
      typeof value.role !== 'string' ||
      value.role.length === 0
    ) {
      throw new Error('Account entry is invalid; check the documented shape.');
    }
    return {
      login: value.login,
      displayName: value.displayName,
      password: value.password,
      role: value.role,
    };
  });
}

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) {
    throw new Error(
      'usage: provision-accounts <accounts.json> (requires NODE_ENV=production and TRASU_PROVISION=1)',
    );
  }
  if (
    process.env.NODE_ENV !== 'production' ||
    process.env.TRASU_PROVISION !== '1'
  ) {
    throw new Error(
      'Refusing to provision: set NODE_ENV=production and TRASU_PROVISION=1 explicitly.',
    );
  }
  const accounts = readAccounts(path);

  await dataSource.initialize();
  try {
    const created: { login: string; participantId: string; role: string }[] =
      [];
    await dataSource.transaction(async (manager) => {
      for (const [code, label] of Object.entries(roleLabels)) {
        await manager.query(
          'INSERT INTO role(code,label) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING',
          [code, label],
        );
      }
      const knownRoles: { code: string }[] = await manager.query(
        'SELECT code FROM role ORDER BY code',
      );
      const codes = new Set(knownRoles.map((role) => role.code));
      for (const account of accounts) {
        if (!codes.has(account.role)) {
          throw new Error(
            `Unknown role "${account.role}". Ratify the role before provisioning accounts.`,
          );
        }
      }
      for (const account of accounts) {
        const existing: { id: string }[] = await manager.query(
          'SELECT id FROM account WHERE login_key = $1',
          [account.login],
        );
        if (existing.length > 0) {
          throw new Error(
            `Account "${account.login}" already exists; nothing was changed.`,
          );
        }
        const participantId = randomUUID();
        const passwordHash = await hashPassword(account.password);
        await manager.query(
          'INSERT INTO participant(id,display_name) VALUES ($1,$2)',
          [participantId, account.displayName],
        );
        await manager.query(
          'INSERT INTO participant_role(participant_id,role_code) VALUES ($1,$2)',
          [participantId, account.role],
        );
        await manager.query(
          'INSERT INTO account(participant_id,login_key,password_hash) VALUES ($1,$2,$3)',
          [participantId, account.login, passwordHash],
        );
        created.push({
          login: account.login,
          participantId,
          role: account.role,
        });
      }
    });
    process.stdout.write(
      `${JSON.stringify({ created, passwordsShown: false }, null, 2)}\n`,
    );
  } finally {
    await dataSource.destroy();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `Account provisioning failed. ${error instanceof Error ? error.message : ''}\n`,
  );
  process.exitCode = 1;
});
