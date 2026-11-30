import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Actor, BoardEvent } from '../../../shared/types.js';
import { createDb, type Db } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { BoardService } from '../tasks/service.js';
import { EventHub, type HubClient } from './hub.js';

const actor: Actor = { clientId: 'c', name: 'Asha' };
let db: Db;
let hub: EventHub;
let service: BoardService;

class TestClient implements HubClient {
  received: Array<{ id: number; event: BoardEvent }> = [];
  constructor(
    readonly id: string,
    public cursor: number,
  ) {}
  deliver(eventId: number, event: BoardEvent) {
    this.received.push({ id: eventId, event });
  }
  get ids() {
    return this.received.map((r) => r.id);
  }
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function create(title: string, svc: BoardService = service) {
  return svc.createTask({ title, description: '', priority: 'low', assignee: '', status: 'backlog' }, actor);
}

beforeAll(async () => {
  db = await createDb({ databaseUrl: null, pgliteDir: null });
  await migrate(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.query('TRUNCATE kanban.tasks, kanban.events RESTART IDENTITY');
  hub = new EventHub({ db, pollMs: 50 });
  service = new BoardService(db, () => hub.notify());
});

afterEach(() => {
  hub.stop();
});

test('delivers new events to a registered client in id order', async () => {
  const client = new TestClient('a', 0);
  hub.register(client);
  await create('one');
  await create('two');
  await waitFor(() => client.received.length === 2);
  expect(client.ids).toEqual([1, 2]);
  expect(client.received.map((r) => r.event.type)).toEqual(['task.created', 'task.created']);
  expect(client.cursor).toBe(2);
});

test('a client registered with an older cursor first receives the backlog, then live events, with no duplicates', async () => {
  await create('one');
  await create('two');
  await create('three');
  const client = new TestClient('a', 1);
  hub.register(client);
  await waitFor(() => client.received.length === 2);
  await create('four');
  await waitFor(() => client.received.length === 3);
  await sleep(120);
  expect(client.ids).toEqual([2, 3, 4]);
});

test('two clients with different cursors each get exactly what they lack', async () => {
  await create('one');
  await create('two');
  await create('three');
  const a = new TestClient('a', 0);
  const b = new TestClient('b', 2);
  hub.register(a);
  hub.register(b);
  await waitFor(() => a.received.length === 3 && b.received.length === 1);
  await create('four');
  await waitFor(() => a.received.length === 4 && b.received.length === 2);
  await sleep(120);
  expect(a.ids).toEqual([1, 2, 3, 4]);
  expect(b.ids).toEqual([3, 4]);
});

test('poll picks up events written without notify (another instance)', async () => {
  const client = new TestClient('a', 0);
  hub.register(client);
  const otherInstance = new BoardService(db);
  await create('from elsewhere', otherInstance);
  await waitFor(() => client.received.length === 1, 1000);
  expect(client.ids).toEqual([1]);
});

test('a client whose delivery throws is dropped without affecting others', async () => {
  const healthy = new TestClient('ok', 0);
  const broken: HubClient = {
    id: 'broken',
    cursor: 0,
    deliver() {
      throw new Error('socket closed');
    },
  };
  hub.register(broken);
  hub.register(healthy);
  await create('one');
  await waitFor(() => healthy.received.length === 1);
  expect(hub.size).toBe(1);
});

test('polling stops when the last client unregisters', async () => {
  let queries = 0;
  const counted: Db = {
    ...db,
    query: (sql, params) => {
      queries++;
      return db.query(sql, params);
    },
  };
  hub.stop();
  hub = new EventHub({ db: counted, pollMs: 20 });
  const unregister = hub.register(new TestClient('a', 0));
  await sleep(100);
  expect(queries).toBeGreaterThan(1);
  unregister();
  await sleep(30);
  const afterStop = queries;
  await sleep(150);
  expect(queries).toBe(afterStop);
  expect(hub.size).toBe(0);
});
