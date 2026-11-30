import { loadConfig, type Config } from '../src/config.js';
import { createRuntime, type Runtime } from '../src/runtime.js';

export type TestRuntime = Runtime & { close(): Promise<void>; reset(): Promise<void> };

/** A full server runtime on an in-memory PGlite database, with simulated failures off and no seed. */
export async function makeTestRuntime(overrides: Partial<Config> = {}): Promise<TestRuntime> {
  const config: Config = { ...loadConfig({}), pgliteDir: null, failureRate: 0, seed: false, ...overrides };
  const runtime = await createRuntime(config);
  return {
    ...runtime,
    async reset() {
      await runtime.db.query('TRUNCATE kanban.tasks, kanban.events RESTART IDENTITY');
    },
    async close() {
      runtime.hub.stop();
      await runtime.db.close();
    },
  };
}

export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
