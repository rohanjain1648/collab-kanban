import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Presence } from '../../shared/types.js';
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

const presenceLists = (frames: SseFrame[]) =>
  frames.filter((f) => f.event === 'presence').map((f) => (JSON.parse(f.data!) as Presence[]).map((p) => p.name).sort());

const streamUrl = (clientId: string, name: string) =>
  `${server.url}/api/events?clientId=${clientId}&name=${encodeURIComponent(name)}`;

test('each stream sees who is online, and a closed stream leaves the list', async () => {
  let bob: Promise<unknown> | null = null;
  const alice = await readSse(streamUrl('tab-alice', 'Alice'), {
    timeoutMs: 5000,
    onFrame: (_frame, frames) => {
      const lists = presenceLists(frames);
      if (!bob && lists.some((l) => l.includes('Alice'))) {
        bob = readSse(streamUrl('tab-bob', 'Bob Rao'), {
          until: (bobFrames) => presenceLists(bobFrames).some((l) => l.length === 2),
        });
      }
    },
    until: (frames) => {
      const lists = presenceLists(frames);
      const sawBoth = lists.findIndex((l) => l.join() === 'Alice,Bob Rao');
      return sawBoth >= 0 && lists.slice(sawBoth + 1).some((l) => l.join() === 'Alice');
    },
  });
  await bob;
  const lists = presenceLists(alice.frames);
  expect(lists[0]).toEqual(['Alice']);
  expect(lists).toContainEqual(['Alice', 'Bob Rao']);
  expect(lists.at(-1)).toEqual(['Alice']);
});

test('a stream without a client id is not listed', async () => {
  const { frames } = await readSse(`${server.url}/api/events`, {
    until: (all) => all.some((f) => f.event === 'presence'),
  });
  // Other tests' tabs may still be leaving; this stream must simply not add an entry of its own.
  expect(presenceLists(frames)[0]).not.toContain('Someone');
});
