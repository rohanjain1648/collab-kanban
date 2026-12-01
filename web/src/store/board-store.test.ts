import type { BoardResponse, Task } from '@shared/types';
import { COLUMNS } from '@shared/constants';
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { ApiError } from '../lib/api';
import { FakeApi, flush, later, makeTask, updatedEvent } from '../test/fixtures';
import { BoardStore } from './board-store';

const ME = 'my-tab';
const EPOCH = 'e1';
let api: FakeApi;
let notify: { error: Mock<(message: string, retry?: () => void) => void> };
let store: BoardStore;

function board(tasks: Task[], eventId = 0): BoardResponse {
  return { columns: COLUMNS.map((c) => ({ ...c })), tasks, cursor: `${EPOCH}.${eventId}` };
}

async function loaded(tasks: Task[]): Promise<void> {
  const loading = store.load();
  api.last('getBoard').d.resolve(board(tasks));
  await loading;
}

const simulated = () => new ApiError(503, 'SIMULATED_FAILURE', 'Simulated server failure.');
const view = (id: string) => store.getSnapshot().tasks.get(id);

beforeEach(() => {
  api = new FakeApi();
  notify = { error: vi.fn<(message: string, retry?: () => void) => void>() };
  store = new BoardStore({ api, clientId: ME, notify, retryDelaysMs: [0, 0, 0] });
});

describe('load', () => {
  test('retries a failed GET /api/board (simulated failure) and then becomes ready', async () => {
    const loading = store.load();
    expect(store.getSnapshot().phase).toBe('loading');
    api.last('getBoard').d.reject(simulated());
    await vi.waitFor(() => expect(api.count('getBoard')).toBe(2));
    const task = makeTask();
    api.last('getBoard').d.resolve(board([task], 4));
    await loading;
    expect(api.count('getBoard')).toBe(2);
    expect(store.getSnapshot()).toMatchObject({ phase: 'ready', cursor: `${EPOCH}.4` });
    expect(view(task.id)).toEqual(task);
  });

  test('gives up after the retries and reports the error', async () => {
    const loading = store.load();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await vi.waitFor(() => expect(api.count('getBoard')).toBe(attempt));
      api.last('getBoard').d.reject(simulated());
    }
    await loading;
    expect(api.count('getBoard')).toBe(4);
    expect(store.getSnapshot()).toMatchObject({ phase: 'error', loadError: expect.any(String) });
  });
});

describe('optimistic updates and rollback', () => {
  test('moveTask shows the move immediately and keeps it after success', async () => {
    const task = makeTask({ status: 'todo' });
    await loaded([task]);
    store.moveTask(task.id, 'done', 99);
    expect(view(task.id)).toMatchObject({ status: 'done', position: 99 });
    expect(store.getSnapshot().pendingTaskIds.has(task.id)).toBe(true);

    await flush();
    const server = { ...task, status: 'done' as const, position: 99, updatedAt: later(task) };
    api.last('updateTask').d.resolve(server);
    await flush();
    expect(view(task.id)).toEqual(server);
    expect(store.getSnapshot().pendingTaskIds.size).toBe(0);
  });

  test('a failed move is rolled back and notify.error gets a retry callback that re-sends it', async () => {
    const task = makeTask({ title: 'Fix login', status: 'todo' });
    await loaded([task]);
    store.moveTask(task.id, 'done', 99);
    await flush();
    api.last('updateTask').d.reject(simulated());
    await flush();

    expect(view(task.id)).toEqual(task);
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('Fix login'), expect.any(Function));

    const retry = notify.error.mock.calls[0]![1] as () => void;
    retry();
    expect(view(task.id)).toMatchObject({ status: 'done', position: 99 });
    await flush();
    expect(api.last('updateTask').args).toEqual([task.id, { status: 'done', position: 99 }]);
  });

  test('rollback keeps remote changes that arrived while the request was in flight', async () => {
    const mine = makeTask({ title: 'Mine', status: 'todo' });
    const theirs = makeTask({ title: 'Theirs', status: 'todo' });
    await loaded([mine, theirs]);

    store.moveTask(mine.id, 'done', 5);
    store.applyEvent(updatedEvent({ ...mine, title: 'Mine (renamed)', updatedAt: later(mine) }, ['title']), `${EPOCH}.1`);
    store.applyEvent(updatedEvent({ ...theirs, status: 'in_progress', updatedAt: later(theirs) }, ['status']), `${EPOCH}.2`);
    await flush();
    api.last('updateTask').d.reject(simulated());
    await flush();

    expect(view(mine.id)).toMatchObject({ title: 'Mine (renamed)', status: 'todo' });
    expect(view(theirs.id)).toMatchObject({ status: 'in_progress' });
  });

  test('an event never overrides a pending op: remote title and my pending status both show', async () => {
    const task = makeTask({ title: 'Old', status: 'todo' });
    await loaded([task]);
    store.moveTask(task.id, 'done', 7);
    store.applyEvent(updatedEvent({ ...task, title: 'New', updatedAt: later(task) }, ['title']), `${EPOCH}.1`);
    expect(view(task.id)).toMatchObject({ title: 'New', status: 'done', position: 7 });
  });

  test('requests for the same task are sent one after another, in order', async () => {
    const task = makeTask();
    await loaded([task]);
    store.updateTask(task.id, { priority: 'high' });
    store.updateTask(task.id, { title: 'Second' });
    await flush();
    expect(api.count('updateTask')).toBe(1);

    api.last('updateTask').d.resolve({ ...task, priority: 'high', updatedAt: later(task) });
    await flush();
    expect(api.count('updateTask')).toBe(2);
    expect(api.last('updateTask').args).toEqual([task.id, { title: 'Second' }]);
  });

  test('a failed create removes the task and cancels updates queued behind it', async () => {
    await loaded([]);
    const id = store.createTask({ title: 'Brand new', status: 'backlog' });
    expect(view(id)).toMatchObject({ title: 'Brand new', status: 'backlog', position: 1024 });
    store.updateTask(id, { priority: 'high' });
    await flush();
    api.last('createTask').d.reject(simulated());
    await flush();
    await flush();

    expect(view(id)).toBeUndefined();
    expect(api.count('updateTask')).toBe(0);
    expect(store.getSnapshot().pendingTaskIds.size).toBe(0);
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  test('createTask places the task at the top of its column and sends a full request', async () => {
    const existing = makeTask({ status: 'todo', position: 2048 });
    await loaded([existing]);
    const id = store.createTask({ title: '  Spaced  ', status: 'todo', priority: 'high', assignee: ' Diya ' });
    await flush();
    expect(api.last('createTask').args[0]).toEqual({
      id,
      title: 'Spaced',
      description: '',
      priority: 'high',
      assignee: 'Diya',
      status: 'todo',
      position: 1024,
    });
  });

  test('update 404 removes the task and says someone else deleted it', async () => {
    const task = makeTask({ title: 'Gone' });
    await loaded([task]);
    store.updateTask(task.id, { title: 'Edited' });
    await flush();
    api.last('updateTask').d.reject(new ApiError(404, 'TASK_NOT_FOUND', 'missing'));
    await flush();
    expect(view(task.id)).toBeUndefined();
    expect(notify.error).toHaveBeenCalledWith(expect.stringMatching(/deleted by someone else/));
  });

  test('delete 404 counts as success', async () => {
    const task = makeTask();
    await loaded([task]);
    store.deleteTask(task.id);
    expect(view(task.id)).toBeUndefined();
    await flush();
    api.last('deleteTask').d.reject(new ApiError(404, 'TASK_NOT_FOUND', 'missing'));
    await flush();
    expect(view(task.id)).toBeUndefined();
    expect(notify.error).not.toHaveBeenCalled();
  });

  test('a failed delete puts the task back where it was', async () => {
    const task = makeTask({ status: 'in_progress', position: 3 });
    await loaded([task]);
    store.deleteTask(task.id);
    await flush();
    api.last('deleteTask').d.reject(simulated());
    await flush();
    expect(view(task.id)).toEqual(task);
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  test('a move to another column sends its position even when the number happens to be unchanged', async () => {
    const task = makeTask({ status: 'todo', position: 1024 });
    await loaded([task]);
    store.moveTask(task.id, 'done', 1024);
    await flush();
    expect(api.last('updateTask').args).toEqual([task.id, { status: 'done', position: 1024 }]);
  });

  test('an update that changes nothing sends no request', async () => {
    const task = makeTask({ priority: 'low' });
    await loaded([task]);
    store.updateTask(task.id, { priority: 'low' });
    await flush();
    expect(api.count('updateTask')).toBe(0);
  });
});

describe('real-time events', () => {
  test('stale and duplicate events are ignored', async () => {
    const task = makeTask({ title: 'Current', updatedAt: '2026-11-30T10:00:05.000Z' });
    await loaded([task]);
    store.applyEvent(updatedEvent({ ...task, title: 'Stale', updatedAt: '2026-11-30T10:00:01.000Z' }, ['title']), `${EPOCH}.1`);
    store.applyEvent(updatedEvent({ ...task, title: 'Duplicate' }, ['title']), `${EPOCH}.2`);
    expect(view(task.id)?.title).toBe('Current');
    expect(store.getSnapshot().cursor).toBe(`${EPOCH}.2`);
  });

  test('a task.deleted event tombstones the task; a late task.updated for it is ignored', async () => {
    const task = makeTask();
    await loaded([task]);
    store.applyEvent({ type: 'task.deleted', taskId: task.id, actor: { clientId: 'other', name: 'Diya' } }, `${EPOCH}.1`);
    store.applyEvent(updatedEvent({ ...task, title: 'Zombie', updatedAt: later(task) }, ['title']), `${EPOCH}.2`);
    expect(view(task.id)).toBeUndefined();
  });

  test('a task.created event from another tab adds the task', async () => {
    await loaded([]);
    const task = makeTask({ title: 'From Diya' });
    store.applyEvent({ type: 'task.created', task, actor: { clientId: 'other', name: 'Diya' } }, `${EPOCH}.1`);
    expect(view(task.id)).toEqual(task);
  });

  test('events received between beginDrag and endDrag are applied only after endDrag', async () => {
    const task = makeTask({ title: 'Before' });
    await loaded([task]);
    store.beginDrag();
    store.applyEvent(updatedEvent({ ...task, title: 'After', updatedAt: later(task) }, ['title']), `${EPOCH}.1`);
    expect(view(task.id)?.title).toBe('Before');
    store.endDrag();
    expect(view(task.id)?.title).toBe('After');
    expect(store.getSnapshot().cursor).toBe(`${EPOCH}.1`);
  });

  test('remoteChanges records other clients only, latest change per task', async () => {
    const task = makeTask();
    await loaded([task]);
    store.applyEvent(updatedEvent({ ...task, priority: 'high', updatedAt: later(task, 1) }, ['priority'], ME, 'Me'), `${EPOCH}.1`);
    store.applyEvent(updatedEvent({ ...task, position: 1, updatedAt: later(task, 2) }, ['position'], null, null), `${EPOCH}.2`);
    expect(store.getSnapshot().remoteChanges.size).toBe(0);

    store.applyEvent(updatedEvent({ ...task, title: 'Renamed', updatedAt: later(task, 3) }, ['title'], 'other', 'Diya'), `${EPOCH}.3`);
    expect(store.getSnapshot().remoteChanges.get(task.id)).toMatchObject({ actorName: 'Diya', kind: 'updated', fields: ['title'] });

    store.applyEvent({ type: 'task.deleted', taskId: task.id, actor: { clientId: 'other', name: 'Kabir' } }, `${EPOCH}.4`);
    expect(store.getSnapshot().remoteChanges.get(task.id)).toMatchObject({ actorName: 'Kabir', kind: 'deleted' });
  });

  test('resync replaces confirmed tasks but keeps pending ops on top', async () => {
    const task = makeTask({ title: 'Old title', status: 'todo' });
    const gone = makeTask();
    await loaded([task, gone]);
    store.moveTask(task.id, 'done', 1);

    const resyncing = store.resync();
    api.last('getBoard').d.resolve(board([{ ...task, title: 'Fresh title', updatedAt: later(task) }], 9));
    await resyncing;

    expect(view(task.id)).toMatchObject({ title: 'Fresh title', status: 'done', position: 1 });
    expect(view(gone.id)).toBeUndefined();
    expect(store.getSnapshot().cursor).toBe(`${EPOCH}.9`);
  });

  test('setPresence publishes who is online', async () => {
    await loaded([]);
    expect(store.getSnapshot().online).toEqual([]);
    store.setPresence([{ clientId: 'a', name: 'Alice' }]);
    expect(store.getSnapshot().online).toEqual([{ clientId: 'a', name: 'Alice' }]);
  });

  test('subscribers are notified and the snapshot is stable between changes', async () => {
    const listener = vi.fn();
    store.subscribe(listener);
    const task = makeTask();
    await loaded([task]);
    const snapshot = store.getSnapshot();
    expect(store.getSnapshot()).toBe(snapshot);
    const calls = listener.mock.calls.length;
    store.setConnection('live');
    expect(listener.mock.calls.length).toBe(calls + 1);
    expect(store.getSnapshot().connection).toBe('live');
  });
});
