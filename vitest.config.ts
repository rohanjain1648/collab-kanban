import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Each server test file boots an embedded Postgres (PGlite); unbounded parallelism exhausts
    // memory on ordinary laptops (workers crash or time out). Four workers keep the run stable.
    maxWorkers: 4,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['shared/**/*.test.ts', 'server/**/*.test.ts'],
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
        },
      },
    ],
  },
});
