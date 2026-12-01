import { COLUMNS } from '@shared/constants';
import type { BoardEvent } from '@shared/types';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { clientId, getDisplayName } from '../lib/identity';
import { FakeApi, makeTask } from '../test/fixtures';
import { BoardStore } from './board-store';
import { connectRealtime, type EventSourceLike } from './realtime';

class FakeEventSource implements EventSourceLike {
  static instances: FakeEventSource[] = [];
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, Array<(e: MessageEvent) => void>>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  close() {
    this.closed = true;
    this.readyState = 2;
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  message(data: unknown, lastEventId: string) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data), lastEventId }));
  }

  emit(type: string, data = '{}') {
    for (const fn of this.listeners.get(type) ?? []) fn(new MessageEvent(type, { data }));
  }

  fail(readyState: 0 | 2) {
    this.readyState = readyState;
    this.onerror?.(new Event('error'));
  }
}

let store: BoardStore;
let api: FakeApi;
let connection: { close(): void } | null = null;

const latest = () => FakeEventSource.instances.at(-1)!;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadedStore(cursor: string) {
  const loading = store.load();
  api.last('getBoard').d.resolve({ columns: COLUMNS.map((c) => ({ ...c })), tasks: [], cursor });
  await loading;
}

function connect() {
  connection = connectRealtime({
    store,
    createEventSource: (url) => new FakeEventSource(url),
    backoffMs: [30, 30],
  });
}

beforeEach(() => {
  FakeEventSource.instances = [];
  api = new FakeApi();
  store = new BoardStore({ api, clientId, notify: { error: () => {} }, retryDelaysMs: [] });
});

afterEach(() => {
  connection?.close();
  connection = null;
});

test('opens /api/events with the store cursor and this tab id', async () => {
  await loadedStore('e1.4');
  connect();
  const url = new URL(latest().url, 'http://localhost');
  expect(url.pathname).toBe('/api/events');
  expect(url.searchParams.get('since')).toBe('e1.4');
  expect(url.searchParams.get('clientId')).toBe(clientId);
  expect(store.getSnapshot().connection).toBe('connecting');
});

test('onopen marks the board live; each message is applied with its event id', async () => {
  await loadedStore('e1.4');
  const apply = vi.spyOn(store, 'applyEvent');
  connect();
  latest().open();
  expect(store.getSnapshot().connection).toBe('live');

  const event: BoardEvent = { type: 'task.created', task: makeTask(), actor: { clientId: 'x', name: 'Diya' } };
  latest().message(event, 'e1.5');
  expect(apply).toHaveBeenCalledWith(event, 'e1.5');
});

test('a malformed message is ignored', async () => {
  await loadedStore('e1.4');
  const apply = vi.spyOn(store, 'applyEvent');
  connect();
  latest().onmessage?.(new MessageEvent('message', { data: 'not json', lastEventId: 'e1.5' }));
  expect(apply).not.toHaveBeenCalled();
});

test('an error while CONNECTING means the browser is retrying by itself', async () => {
  await loadedStore('e1.4');
  connect();
  latest().open();
  latest().fail(0);
  expect(store.getSnapshot().connection).toBe('reconnecting');
  await sleep(60);
  expect(FakeEventSource.instances).toHaveLength(1);
});

test('a CLOSED stream is reopened after a backoff with the latest cursor', async () => {
  await loadedStore('e1.4');
  connect();
  latest().open();
  latest().message({ type: 'task.created', task: makeTask(), actor: { clientId: 'x', name: null } }, 'e1.9');
  const first = latest();
  first.fail(2);
  expect(store.getSnapshot().connection).toBe('reconnecting');
  expect(first.closed).toBe(true);

  await sleep(60);
  expect(FakeEventSource.instances).toHaveLength(2);
  expect(new URL(latest().url, 'http://localhost').searchParams.get('since')).toBe('e1.9');
  latest().open();
  expect(store.getSnapshot().connection).toBe('live');
});

test('repeated failures report the board as offline', async () => {
  await loadedStore('e1.4');
  connect();
  for (let i = 0; i < 3; i++) {
    latest().fail(2);
    await sleep(45);
  }
  expect(store.getSnapshot().connection).toBe('offline');
});

test('event "resync" asks the store to refetch the board', async () => {
  await loadedStore('e1.4');
  const resync = vi.spyOn(store, 'resync').mockResolvedValue();
  connect();
  latest().emit('resync');
  expect(resync).toHaveBeenCalledTimes(1);
});

test('identifies the tab by name so others can see who is online', async () => {
  await loadedStore('e1.4');
  connect();
  expect(new URL(latest().url, 'http://localhost').searchParams.get('name')).toBe(getDisplayName());
});

test('event "presence" updates who is online', async () => {
  await loadedStore('e1.4');
  const setPresence = vi.spyOn(store, 'setPresence');
  connect();
  latest().emit('presence', JSON.stringify([{ clientId: 'a', name: 'Alice' }]));
  expect(setPresence).toHaveBeenCalledWith([{ clientId: 'a', name: 'Alice' }]);
});

test('close() stops the stream and any pending reconnect', async () => {
  await loadedStore('e1.4');
  connect();
  latest().fail(2);
  connection!.close();
  await sleep(60);
  expect(FakeEventSource.instances).toHaveLength(1);
});
