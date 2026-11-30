import { mkdirSync } from 'node:fs';

export interface Queryable {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

/** One SQL dialect (Postgres) behind two drivers: node-postgres for a real server, PGlite embedded. */
export interface Db extends Queryable {
  readonly kind: 'pglite' | 'postgres';
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** The underlying driver object (pg Pool or PGlite instance), for platform integrations. */
  readonly native: unknown;
}

export async function createDb(opts: { databaseUrl: string | null; pgliteDir: string | null }): Promise<Db> {
  return opts.databaseUrl ? createPostgresDb(opts.databaseUrl) : createPgliteDb(opts.pgliteDir);
}

async function createPgliteDb(dir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const pglite = dir ? new PGlite(dir) : new PGlite();
  await pglite.waitReady;
  return {
    kind: 'pglite',
    native: pglite,
    async query<R>(sql: string, params?: unknown[]) {
      const result = await pglite.query<R>(sql, params);
      return { rows: result.rows };
    },
    transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      return pglite.transaction((tx) =>
        fn({
          async query<R>(sql: string, params?: unknown[]) {
            const result = await tx.query<R>(sql, params);
            return { rows: result.rows };
          },
        }),
      );
    },
    async close() {
      await pglite.close();
    },
  };
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '';
}

async function createPostgresDb(databaseUrl: string): Promise<Db> {
  const { default: pg } = await import('pg');
  // TLS is configured explicitly below. An sslmode in the URL would override it (and enable
  // certificate verification that managed poolers with private CAs fail), so drop it.
  const url = new URL(databaseUrl);
  url.searchParams.delete('sslmode');
  const pool = new pg.Pool({
    connectionString: url.toString(),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: isLocalHost(url.hostname) ? false : { rejectUnauthorized: false },
  });
  // A dropped idle connection must not crash the process; the pool replaces it.
  pool.on('error', (error) => console.error('[db] idle client error:', error.message));

  return {
    kind: 'postgres',
    native: pool,
    async query<R>(sql: string, params?: unknown[]) {
      const result = await pool.query(sql, params);
      return { rows: result.rows as R[] };
    },
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          async query<R>(sql: string, params?: unknown[]) {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[] };
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
