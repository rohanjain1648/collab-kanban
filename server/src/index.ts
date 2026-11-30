import { createServer } from 'node:http';
import { loadConfig } from './config.js';
import { getRuntime } from './runtime.js';

try {
  process.loadEnvFile();
} catch {
  // No .env file: every setting has a default.
}

const config = loadConfig();
const runtime = await getRuntime(config);
const server = createServer(runtime.app);

server.listen(config.port, () => {
  const database = runtime.db.kind === 'pglite' ? `PGlite (${config.pgliteDir ?? 'in memory'})` : 'Postgres';
  console.log(`[server] http://localhost:${config.port}  database: ${database}  failure rate: ${config.failureRate}`);
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal} received, shutting down`);
  runtime.hub.stop();
  server.closeAllConnections();
  server.close();
  await runtime.db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
