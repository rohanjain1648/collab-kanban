import type { Express } from 'express';
import { createApp, type AppDeps } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createDb } from './db/client.js';
import { migrate } from './db/migrate.js';
import { seedIfFresh } from './db/seed.js';
import { EventHub } from './realtime/hub.js';
import { PresenceTracker } from './realtime/presence.js';
import { getEpoch } from './tasks/repository.js';
import { BoardService } from './tasks/service.js';

export type Runtime = AppDeps & { app: Express };

/** Wires database, migrations, seed, event hub, service and the Express app. */
export async function createRuntime(config: Config): Promise<Runtime> {
  const db = await createDb(config);
  await migrate(db);
  if (config.seed) await seedIfFresh(db);
  const hub = new EventHub({ db, pollMs: config.pollMs });
  const presence = new PresenceTracker({ db, pollMs: config.presencePollMs, ttlMs: 45_000 });
  const service = new BoardService(db, () => hub.notify());
  const epoch = await getEpoch(db);
  const deps: AppDeps = { config, db, hub, presence, service, epoch };
  return { ...deps, app: createApp(deps) };
}

let shared: Promise<Runtime> | null = null;

/**
 * The process-wide runtime, created once (serverless instances reuse it across requests).
 * A failed start is forgotten so the next request retries instead of failing forever.
 */
export function getRuntime(config: Config = loadConfig()): Promise<Runtime> {
  shared ??= createRuntime(config).catch((error: unknown) => {
    shared = null;
    throw error;
  });
  return shared;
}
