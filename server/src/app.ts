import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import express, { type Express } from 'express';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { chaosMiddleware } from './http/chaos.js';
import { errorHandler, HttpError, notFoundHandler } from './http/errors.js';
import type { EventHub } from './realtime/hub.js';
import type { PresenceTracker } from './realtime/presence.js';
import { eventsHandler } from './realtime/sse.js';
import { pruneEvents } from './tasks/repository.js';
import { taskRoutes } from './tasks/routes.js';
import type { BoardService } from './tasks/service.js';

export interface AppDeps {
  config: Config;
  db: Db;
  hub: EventHub;
  presence: PresenceTracker;
  service: BoardService;
  /** Random id of this database; prefixes every event-stream cursor. */
  epoch: string;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', async (req, res) => {
    if (req.query.deep) await deps.db.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use(chaosMiddleware(deps.config));
  app.use('/api', taskRoutes(deps.service));
  app.get('/api/events', eventsHandler(deps));
  app.get('/api/cron/maintenance', async (req, res) => {
    if (deps.config.cronSecret && !bearerMatches(req.get('authorization'), deps.config.cronSecret)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid cron secret.');
    }
    const pruned = await pruneEvents(deps.db, deps.config.eventRetention);
    res.json({ ok: true, pruned });
  });
  app.use('/api', notFoundHandler);

  if (deps.config.serveStatic) serveFrontend(app, path.resolve(deps.config.serveStatic));

  app.use(errorHandler);
  return app;
}

function bearerMatches(header: string | undefined, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Standalone mode: serve the built SPA, with index.html as the fallback for client-side URLs. */
function serveFrontend(app: Express, dir: string): void {
  app.use(express.static(dir, { index: false, maxAge: '1y', immutable: true }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(dir, 'index.html'));
  });
}
