import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { CreateTaskData } from '../../../shared/schemas.js';
import type { Actor, BoardEvent } from '../../../shared/types.js';
import { createDb, type Db } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { HttpError } from '../http/errors.js';
import { getEpoch, listTasks, readEvents } from './repository.js';
import { BoardService, nextUpdatedAt } from './service.js';

const actor: Actor = { clientId: 'client-a', name: 'Asha' };
let db: Db;
let service: BoardService;
let commits = 0;

function input(overrides: Partial<CreateTaskData> & { title: string }): CreateTaskData {
  return { description: '', priority: 'medium', assignee: '', status: 'backlog', ...overrides };
}

async function events(): Promise<BoardEvent[]> {
  return (await readEvents(db, 0, 1000)).map((row) => row.event);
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
  commits = 0;
  service = new BoardService(db, () => {
    commits++;
  });
});

test('getBoard on a fresh db returns ordered columns, no tasks and cursor "<epoch>.0"', async () => {
  const board = await service.getBoard();
  expect(board.columns).toEqual([
    { id: 'backlog', title: 'Backlog' },
    { id: 'todo', title: 'Todo' },
    { id: 'in_progress', title: 'In Progress' },
    { id: 'done', title: 'Done' },
  ]);
  expect(board.tasks).toEqual([]);
  expect(board.cursor).toBe(`${await getEpoch(db)}.0`);
});

test('getBoard cursor points at the latest event', async () => {
  await service.createTask(input({ title: 'A' }), actor);
  await service.createTask(input({ title: 'B' }), actor);
  expect((await service.getBoard()).cursor).toBe(`${await getEpoch(db)}.2`);
});

describe('createTask', () => {
  test('puts the task at the top of its column and records task.created with the actor', async () => {
    const first = await service.createTask(input({ title: 'First', status: 'todo' }), actor);
    const second = await service.createTask(input({ title: 'Second', status: 'todo' }), actor);

    expect(first.created).toBe(true);
    expect(first.task.position).toBe(1024);
    expect(second.task.position).toBeLessThan(first.task.position);
    expect(second.task.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect((await events()).at(-1)).toEqual({ type: 'task.created', task: second.task, actor });
  });

  test('keeps an explicit position and the client-generated id', async () => {
    const id = '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b';
    const { task } = await service.createTask(input({ id, title: 'Mine', position: 4096 }), actor);
    expect(task).toMatchObject({ id, position: 4096 });
  });

  test('with an existing id returns it with created=false and records nothing', async () => {
    const id = '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b';
    const original = await service.createTask(input({ id, title: 'Original' }), actor);
    const retry = await service.createTask(input({ id, title: 'Retry' }), actor);
    expect(retry).toEqual({ task: original.task, created: false });
    expect(await events()).toHaveLength(1);
  });

  test('fails with 409 BOARD_FULL at 500 tasks', async () => {
    await db.query(
      `INSERT INTO kanban.tasks (id, title, description, priority, assignee, status, position, updated_at)
       SELECT gen_random_uuid()::text, 'T' || g, '', 'low', '', 'backlog', g, now() FROM generate_series(1, 500) AS g`,
    );
    const attempt = service.createTask(input({ title: 'One too many' }), actor);
    await expect(attempt).rejects.toBeInstanceOf(HttpError);
    await expect(attempt).rejects.toMatchObject({ status: 409, code: 'BOARD_FULL' });
  });
});

describe('updateTask', () => {
  test('changes only given fields, reports changed fields, bumps updatedAt', async () => {
    const { task } = await service.createTask(input({ title: 'Fix', description: 'keep me' }), actor);
    const updated = await service.updateTask(task.id, { priority: 'high' }, actor);

    expect(updated).toMatchObject({ ...task, priority: 'high', updatedAt: expect.any(String) });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));
    expect((await events()).at(-1)).toEqual({ type: 'task.updated', task: updated, changed: ['priority'], actor });
  });

  test('with identical values records no event and keeps updatedAt', async () => {
    const { task } = await service.createTask(input({ title: 'Same', priority: 'low' }), actor);
    const result = await service.updateTask(task.id, { priority: 'low', title: 'Same' }, actor);
    expect(result).toEqual(task);
    expect(await events()).toHaveLength(1);
  });

  test('with a new status and no position moves the task to the top of that column', async () => {
    const { task: done } = await service.createTask(input({ title: 'Shipped', status: 'done' }), actor);
    const { task } = await service.createTask(input({ title: 'Move me', status: 'backlog' }), actor);
    const moved = await service.updateTask(task.id, { status: 'done' }, actor);

    expect(moved.status).toBe('done');
    expect(moved.position).toBeLessThan(done.position);
    expect((await events()).at(-1)).toMatchObject({ type: 'task.updated', changed: ['status', 'position'] });
  });

  test('throws 404 TASK_NOT_FOUND for an unknown id', async () => {
    await expect(
      service.updateTask('00000000-0000-4000-8000-000000000000', { title: 'x' }, actor),
    ).rejects.toMatchObject({ status: 404, code: 'TASK_NOT_FOUND' });
  });
});

describe('deleteTask', () => {
  test('removes the row and records task.deleted', async () => {
    const { task } = await service.createTask(input({ title: 'Bye' }), actor);
    await service.deleteTask(task.id, actor);
    expect(await listTasks(db)).toEqual([]);
    expect((await events()).at(-1)).toEqual({ type: 'task.deleted', taskId: task.id, actor });
  });

  test('throws 404 TASK_NOT_FOUND for an unknown id', async () => {
    await expect(service.deleteTask('00000000-0000-4000-8000-000000000000', actor)).rejects.toMatchObject({
      status: 404,
      code: 'TASK_NOT_FOUND',
    });
  });
});

test('nextUpdatedAt is strictly increasing within one millisecond', () => {
  const previous = '2026-01-01T00:00:00.500Z';
  expect(nextUpdatedAt(previous, Date.parse(previous))).toBe('2026-01-01T00:00:00.501Z');
  expect(nextUpdatedAt(previous, Date.parse('2026-01-01T00:00:05.000Z'))).toBe('2026-01-01T00:00:05.000Z');
  expect(nextUpdatedAt(null, Date.parse(previous))).toBe(previous);
});

test('renumbers a column when neighbours get closer than 1e-6, with one event per moved task', async () => {
  const { task: a } = await service.createTask(input({ title: 'A', status: 'todo', position: 1 }), actor);
  const { task: b } = await service.createTask(input({ title: 'B', status: 'todo', position: 1 + 1e-7 }), actor);

  expect((await listTasks(db)).map((t) => [t.id, t.position])).toEqual([
    [a.id, 1024],
    [b.id, 2048],
  ]);
  expect(b.position).toBe(2048);

  const renumbered = (await events()).filter(
    (e): e is Extract<BoardEvent, { type: 'task.updated' }> => e.type === 'task.updated',
  );
  expect(renumbered.map((e) => [e.task.id, e.task.position, e.changed, e.actor])).toEqual([
    [a.id, 1024, ['position'], { clientId: null, name: null }],
    [b.id, 2048, ['position'], { clientId: null, name: null }],
  ]);
});

test('onCommitted fires once per successful write and never for failed or no-op ones', async () => {
  const { task } = await service.createTask(input({ title: 'Count me' }), actor);
  expect(commits).toBe(1);
  await service.updateTask(task.id, { title: 'Counted' }, actor);
  expect(commits).toBe(2);
  await service.updateTask(task.id, { title: 'Counted' }, actor);
  expect(commits).toBe(2);
  await expect(service.updateTask('00000000-0000-4000-8000-000000000000', { title: 'x' }, actor)).rejects.toThrow();
  expect(commits).toBe(2);
  await service.deleteTask(task.id, actor);
  expect(commits).toBe(3);
});
