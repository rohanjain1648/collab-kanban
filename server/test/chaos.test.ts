import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import { chaosMiddleware } from '../src/http/chaos.js';
import { makeTestRuntime, type TestRuntime } from './helpers.js';

let rt: TestRuntime;

beforeAll(async () => {
  rt = await makeTestRuntime();
});

afterAll(async () => {
  await rt.close();
});

beforeEach(async () => {
  await rt.reset();
});

function appWith(config: Partial<TestRuntime['config']>) {
  return createApp({ ...rt, config: { ...rt.config, ...config } });
}

test('failureRate 1 fails every mutation with 503 SIMULATED_FAILURE and changes nothing', async () => {
  const failing = appWith({ failureRate: 1 });
  const res = await request(failing).post('/api/tasks').send({ title: 'never saved' }).expect(503);
  expect(res.body).toEqual({ error: { code: 'SIMULATED_FAILURE', message: expect.any(String) } });
  const board = await request(rt.app).get('/api/board').expect(200);
  expect(board.body.tasks).toEqual([]);
});

test('X-Chaos-Failure-Rate: 1 forces failure even when the server default is 0', async () => {
  await request(rt.app).post('/api/tasks').set('X-Chaos-Failure-Rate', '1').send({ title: 'x' }).expect(503);
  await request(rt.app).post('/api/tasks').set('X-Chaos-Failure-Rate', '0').send({ title: 'x' }).expect(201);
});

test('X-Chaos-Failure-Rate: 0 suppresses the server default', async () => {
  await request(appWith({ failureRate: 1 })).get('/api/board').set('X-Chaos-Failure-Rate', '0').expect(200);
});

test('chaos headers are ignored when allowChaosHeaders is false', async () => {
  const strict = appWith({ allowChaosHeaders: false });
  await request(strict).post('/api/tasks').set('X-Chaos-Failure-Rate', '1').send({ title: 'x' }).expect(201);
});

test('the server failure rate still applies when chaos headers are disabled', async () => {
  const strict = appWith({ allowChaosHeaders: false, failureRate: 1 });
  await request(strict).post('/api/tasks').set('X-Chaos-Failure-Rate', '0').send({ title: 'x' }).expect(503);
});

test('GET /api/health is never failed', async () => {
  await request(appWith({ failureRate: 1 })).get('/api/health').expect(200, { ok: true });
});

test('X-Chaos-Latency-Ms delays the response', async () => {
  const started = Date.now();
  await request(rt.app).get('/api/board').set('X-Chaos-Latency-Ms', '150').expect(200);
  expect(Date.now() - started).toBeGreaterThanOrEqual(140);
});

test('the random draw decides each request', async () => {
  const draws = [0.05, 0.5];
  const app = express();
  app.use(chaosMiddleware({ failureRate: 0.1, allowChaosHeaders: true, latencyMs: 0 }, () => draws.shift() ?? 1));
  app.get('/api/thing', (_req, res) => {
    res.json({ ok: true });
  });
  await request(app).get('/api/thing').expect(503);
  await request(app).get('/api/thing').expect(200);
});
