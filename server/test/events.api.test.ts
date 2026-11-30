import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { BoardEvent } from '../../shared/types.js';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { pruneEvents } from '../src/tasks/repository.js';
import { listen, makeTestRuntime, readSse, type SseFrame, type TestRuntime } from './helpers.js';

let rt: TestRuntime;
let server: { url: string; close(): Promise<void> };

beforeAll(async () => {
  rt = await makeTestRuntime();
  server = await listen(rt.app);
});

afterAll(async () => {
  await server.close();
  await rt.close();
});

beforeEach(async () => {
  await rt.reset();
});

async function post(title: string, base = server.url) {
  const res = await fetch(`${base}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  expect(res.status).toBe(201);
}

const dataFrames = (frames: SseFrame[]) => frames.filter((f) => f.data !== undefined && f.event === undefined);
const parse = (frame: SseFrame) => JSON.parse(frame.data!) as BoardEvent;

async function withApp(config: Partial<Config>, fn: (url: string) => Promise<void>) {
  const custom = await listen(createApp({ ...rt, config: { ...rt.config, ...config } }));
  try {
    await fn(custom.url);
  } finally {
    await custom.close();
  }
}

test('streams task.created after a POST, with id "<epoch>.<n>"', async () => {
  const { frames, status } = await readSse(`${server.url}/api/events?since=${rt.epoch}.0`, {
    onFrame: async (frame) => {
      if (frame.event === 'ready') await post('Live one');
    },
    until: (all) => dataFrames(all).length === 1,
  });
  expect(status).toBe(200);
  expect(frames[0]?.retry).toBe(1500);
  const [event] = dataFrames(frames);
  expect(event?.id).toBe(`${rt.epoch}.1`);
  expect(parse(event!)).toMatchObject({ type: 'task.created', task: { title: 'Live one' } });
});

test('?since=<cursor> replays events written before connecting, in order', async () => {
  await post('one');
  await post('two');
  await post('three');
  const { frames } = await readSse(`${server.url}/api/events?since=${rt.epoch}.1`, {
    until: (all) => dataFrames(all).length === 2,
  });
  expect(dataFrames(frames).map((f) => f.id)).toEqual([`${rt.epoch}.2`, `${rt.epoch}.3`]);
  expect(frames.some((f) => f.event === 'resync')).toBe(false);
});

test('Last-Event-ID takes precedence over ?since', async () => {
  await post('one');
  await post('two');
  await post('three');
  const { frames } = await readSse(`${server.url}/api/events?since=${rt.epoch}.0`, {
    headers: { 'Last-Event-ID': `${rt.epoch}.2` },
    until: (all) => dataFrames(all).length === 1,
  });
  expect(dataFrames(frames).map((f) => f.id)).toEqual([`${rt.epoch}.3`]);
});

test('without a cursor the stream is live-only from the current head', async () => {
  await post('old');
  const { frames } = await readSse(`${server.url}/api/events`, {
    onFrame: async (frame) => {
      if (frame.event === 'ready') await post('new');
    },
    until: (all) => dataFrames(all).length === 1,
  });
  expect(dataFrames(frames).map((f) => parse(f).type === 'task.created' && f.id)).toEqual([`${rt.epoch}.2`]);
});

test('a cursor from another epoch gets event: resync, then a ready id at the head, then live events', async () => {
  await post('before');
  const { frames } = await readSse(`${server.url}/api/events?since=some-other-epoch.5`, {
    onFrame: async (frame) => {
      if (frame.event === 'ready') await post('after');
    },
    until: (all) => dataFrames(all).length === 1,
  });
  const resyncIndex = frames.findIndex((f) => f.event === 'resync');
  const ready = frames.find((f) => f.event === 'ready');
  expect(resyncIndex).toBeGreaterThanOrEqual(0);
  expect(ready?.id).toBe(`${rt.epoch}.1`);
  expect(dataFrames(frames).map((f) => f.id)).toEqual([`${rt.epoch}.2`]);
});

test('a cursor older than the retained events gets resync; one at the edge replays', async () => {
  for (const title of ['1', '2', '3', '4', '5']) await post(title);
  await pruneEvents(rt.db, 2); // keeps ids 4 and 5

  const stale = await readSse(`${server.url}/api/events?since=${rt.epoch}.1`, {
    until: (all) => all.some((f) => f.event === 'ready'),
  });
  expect(stale.frames.some((f) => f.event === 'resync')).toBe(true);

  const edge = await readSse(`${server.url}/api/events?since=${rt.epoch}.3`, {
    until: (all) => dataFrames(all).length === 2,
  });
  expect(edge.frames.some((f) => f.event === 'resync')).toBe(false);
  expect(dataFrames(edge.frames).map((f) => f.id)).toEqual([`${rt.epoch}.4`, `${rt.epoch}.5`]);
});

test('heartbeat comments arrive every heartbeatMs', async () => {
  await withApp({ heartbeatMs: 50 }, async (url) => {
    const { frames } = await readSse(`${url}/api/events`, {
      until: (all) => all.filter((f) => f.comment === 'ping').length >= 2,
    });
    expect(frames.filter((f) => f.comment === 'ping').length).toBeGreaterThanOrEqual(2);
  });
});

test('the stream ends after sseMaxMs', async () => {
  await withApp({ sseMaxMs: 200 }, async (url) => {
    const started = Date.now();
    const { ended } = await readSse(`${url}/api/events`, { timeoutMs: 3000 });
    expect(ended).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(180);
  });
});

test('the event stream is exempt from simulated failures', async () => {
  await withApp({ failureRate: 1 }, async (url) => {
    const { status, frames } = await readSse(`${url}/api/events`, {
      until: (all) => all.some((f) => f.event === 'ready'),
    });
    expect(status).toBe(200);
    expect(frames.some((f) => f.event === 'ready')).toBe(true);
  });
});

test('GET /api/cron/maintenance requires Bearer CRON_SECRET when set and prunes to eventRetention', async () => {
  for (const title of ['1', '2', '3', '4', '5']) await post(title);
  await withApp({ cronSecret: 's3cret', eventRetention: 2 }, async (url) => {
    const anonymous = await fetch(`${url}/api/cron/maintenance`);
    expect(anonymous.status).toBe(401);
    expect(((await anonymous.json()) as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');

    const authorized = await fetch(`${url}/api/cron/maintenance`, { headers: { Authorization: 'Bearer s3cret' } });
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toEqual({ ok: true, pruned: 3 });
  });
});
