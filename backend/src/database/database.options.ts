import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import type { EnvironmentVariables } from '../config/env.validation';

type PostgresOptions = Extract<DataSourceOptions, { type: 'postgres' }>;
type PostgresEnvironment = Pick<
  EnvironmentVariables,
  | 'POSTGRES_HOST'
  | 'POSTGRES_PORT'
  | 'POSTGRES_DB'
  | 'POSTGRES_USER'
  | 'POSTGRES_PASSWORD'
> &
  Partial<Pick<EnvironmentVariables, 'POSTGRES_SSL' | 'POSTGRES_SSL_CA'>>;

/** Configuración única para la aplicación y la CLI de migraciones. */
export function databaseOptions(env: PostgresEnvironment): PostgresOptions {
  const sslMode = env.POSTGRES_SSL ?? 'disable';
  const ssl =
    sslMode === 'disable'
      ? undefined
      : {
          rejectUnauthorized: sslMode === 'verify-full',
          ...(env.POSTGRES_SSL_CA
            ? { ca: env.POSTGRES_SSL_CA.replace(/\\n/g, '\n') }
            : {}),
        };
  return {
    type: 'postgres',
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    database: env.POSTGRES_DB,
    username: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    ssl,
    synchronize: false,
    migrationsRun: false,
    migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
  };
}
