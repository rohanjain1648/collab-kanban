import { expect, test } from 'vitest';
import { loadConfig } from './config.js';

test('defaults suit local development', () => {
  expect(loadConfig({})).toMatchObject({
    port: 3001,
    databaseUrl: null,
    pgliteDir: '.data/pglite',
    failureRate: 0.1,
    allowChaosHeaders: true,
    latencyMs: 0,
    sseMaxMs: 0,
    heartbeatMs: 15000,
    pollMs: 1000,
    eventRetention: 5000,
    cronSecret: null,
    serveStatic: null,
    seed: true,
  });
});

test('on Vercel each event stream is capped at 240 s', () => {
  expect(loadConfig({ VERCEL: '1' }).sseMaxMs).toBe(240000);
  expect(loadConfig({ VERCEL: '1', SSE_MAX_MS: '60000' }).sseMaxMs).toBe(60000);
});

test('PGLITE_DIR=memory selects an in-memory database', () => {
  expect(loadConfig({ PGLITE_DIR: 'memory' }).pgliteDir).toBeNull();
});

test('failure rate is clamped to [0, 1] and falls back on garbage', () => {
  expect(loadConfig({ FAILURE_RATE: '2' }).failureRate).toBe(1);
  expect(loadConfig({ FAILURE_RATE: '-1' }).failureRate).toBe(0);
  expect(loadConfig({ FAILURE_RATE: 'x' }).failureRate).toBe(0.1);
  expect(loadConfig({ FAILURE_RATE: '0' }).failureRate).toBe(0);
});

test('reads the remaining settings from the environment', () => {
  expect(
    loadConfig({
      PORT: '4173',
      DATABASE_URL: 'postgresql://u:p@db.example.com:6543/postgres',
      ALLOW_CHAOS_HEADERS: 'false',
      LATENCY_MS: '250',
      CRON_SECRET: 's3cret',
      SERVE_STATIC: 'web/dist',
      SEED: 'false',
    }),
  ).toMatchObject({
    port: 4173,
    databaseUrl: 'postgresql://u:p@db.example.com:6543/postgres',
    allowChaosHeaders: false,
    latencyMs: 250,
    cronSecret: 's3cret',
    serveStatic: 'web/dist',
    seed: false,
  });
});
