import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool } from '@vercel/functions';
import type { Pool } from 'pg';
import { getRuntime } from '../server/src/runtime.js';

/**
 * Vercel entry: every /api/* request is rewritten here (see vercel.json) and handled by the same
 * Express app that runs standalone. The runtime (database pool, migrations, event hub) is created
 * once per function instance and reused across requests.
 */
let poolAttached = false;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let runtime;
  try {
    runtime = await getRuntime();
  } catch (error) {
    console.error('[api] runtime failed to start:', error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'The board is starting up. Please try again.' } }));
    return;
  }
  if (!poolAttached && runtime.db.kind === 'postgres') {
    // Lets Vercel close idle connections before an instance is suspended.
    attachDatabasePool(runtime.db.native as Pool);
    poolAttached = true;
  }
  runtime.app(req, res);
}
