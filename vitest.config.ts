import { defineConfig } from 'vitest/config';

// Each server test file boots an embedded Postgres (PGlite); unbounded parallelism exhausts memory on
// ordinary laptops (workers crash or time out). Four workers keep the run stable. Vitest requires
// projects that share a run to use the same worker count, so both projects set it.
const MAX_WORKERS = 4;

export default defineConfig({
  test: {
    maxWorkers: MAX_WORKERS,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['shared/**/*.test.ts', 'server/**/*.test.ts'],
          maxWorkers: MAX_WORKERS,
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
      {
        extends: './web/vite.config.ts',
        root: './web',
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['src/test/setup.ts'],
          maxWorkers: MAX_WORKERS,
        },
      },
    ],
  },
});
