export interface Config {
  port: number;
  /** Postgres connection string; null selects the embedded PGlite database. */
  databaseUrl: string | null;
  /** PGlite data directory; null keeps the database in memory. */
  pgliteDir: string | null;
  /** Share of non-SSE requests that fail on purpose (0..1). */
  failureRate: number;
  /** Honour X-Chaos-Failure-Rate / X-Chaos-Latency-Ms request headers. */
  allowChaosHeaders: boolean;
  /** Extra latency added to every non-SSE request. */
  latencyMs: number;
  /** Close each SSE stream after this long (0 = never). */
  sseMaxMs: number;
  heartbeatMs: number;
  /** How often the event hub checks the database for events written by other instances. */
  pollMs: number;
  /** How often each instance re-reads who is online (catches tabs on other instances). */
  presencePollMs: number;
  /** How many recent events are kept for replay. */
  eventRetention: number;
  cronSecret: string | null;
  /** Folder with the built frontend to serve (standalone mode). */
  serveStatic: string | null;
  /** Seed demo tasks into a fresh database. */
  seed: boolean;
}

function readNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readString(raw: string | undefined): string | null {
  const value = raw?.trim();
  return value ? value : null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const onVercel = Boolean(env.VERCEL);
  const pgliteDir = env.PGLITE_DIR?.trim();
  return {
    port: readNumber(env.PORT, 3001, 1, 65535),
    databaseUrl: readString(env.DATABASE_URL) ?? readString(env.POSTGRES_URL),
    pgliteDir: pgliteDir === 'memory' ? null : pgliteDir || '.data/pglite',
    failureRate: readNumber(env.FAILURE_RATE, 0.1, 0, 1),
    allowChaosHeaders: env.ALLOW_CHAOS_HEADERS?.trim().toLowerCase() !== 'false',
    latencyMs: readNumber(env.LATENCY_MS, 0, 0, 30_000),
    sseMaxMs: readNumber(env.SSE_MAX_MS, onVercel ? 240_000 : 0, 0, 24 * 60 * 60 * 1000),
    heartbeatMs: readNumber(env.HEARTBEAT_MS, 15_000, 10, 120_000),
    pollMs: readNumber(env.POLL_MS, 1_000, 10, 60_000),
    presencePollMs: readNumber(env.PRESENCE_POLL_MS, 5_000, 50, 60_000),
    eventRetention: readNumber(env.EVENT_RETENTION, 5_000, 100, 1_000_000),
    cronSecret: readString(env.CRON_SECRET),
    serveStatic: readString(env.SERVE_STATIC),
    seed: env.SEED?.trim().toLowerCase() !== 'false',
  };
}
