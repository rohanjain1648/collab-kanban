import { describe, expect, test } from 'vitest';
import { later, makeTask } from '../test/fixtures';
import { deriveTasks, groupByStatus, mergeServerTask, removeServerTask, type BoardData, type PendingOp } from './board-state';

function data(tasks: ReturnType<typeof makeTask>[], pending: PendingOp[] = []): BoardData {
  return { confirmed: new Map(tasks.map((t) => [t.id, t])), tombstones: new Set(), pending };
}

describe('mergeServerTask', () => {
  test('ignores an older or equal updatedAt and accepts a newer one', () => {
    const task = makeTask({ title: 'Current' });
    const base = data([task]);
    const older = { ...task, title: 'Older', updatedAt: later(task, -1000) };
    const same = { ...task, title: 'Same time' };
    const newer = { ...task, title: 'Newer', updatedAt: later(task) };

    expect(mergeServerTask(base, older)).toBe(base);
    expect(mergeServerTask(base, same)).toBe(base);
    expect(mergeServerTask(base, newer).confirmed.get(task.id)?.title).toBe('Newer');
  });

  test('ignores tombstoned ids', () => {
    const task = makeTask();
    const deleted = removeServerTask(data([task]), task.id);
    expect(deleted.confirmed.has(task.id)).toBe(false);
    expect(mergeServerTask(deleted, { ...task, updatedAt: later(task) })).toBe(deleted);
  });
});

describe('deriveTasks', () => {
  test('applies update patches on top of the confirmed task and skips ops for missing tasks', () => {
    const task = makeTask({ title: 'Mine', status: 'todo' });
    const view = deriveTasks(
      data(
        [task],
        [
          { opId: '1', taskId: task.id, kind: 'update', patch: { status: 'done', position: 5 } },
          { opId: '2', taskId: 'missing', kind: 'update', patch: { title: 'ghost' } },
        ],
      ),
    );
    expect(view.get(task.id)).toEqual({ ...task, status: 'done', position: 5 });
    expect(view.has('missing')).toBe(false);
  });

  test('a delete op hides the task; a create op adds it', () => {
    const kept = makeTask();
    const removed = makeTask();
    const created = makeTask();
    const view = deriveTasks(
      data(
        [kept, removed],
        [
          { opId: '1', taskId: removed.id, kind: 'delete' },
          { opId: '2', taskId: created.id, kind: 'create', task: created },
        ],
      ),
    );
    expect([...view.keys()].sort()).toEqual([kept.id, created.id].sort());
  });

  test('prefers the confirmed copy when a create op is already confirmed', () => {
    const optimistic = makeTask({ title: 'optimistic' });
    const confirmed = { ...optimistic, title: 'from server', updatedAt: later(optimistic) };
    const view = deriveTasks(data([confirmed], [{ opId: '1', taskId: optimistic.id, kind: 'create', task: optimistic }]));
    expect(view.get(optimistic.id)?.title).toBe('from server');
  });

  test('ignores patch keys whose value is undefined', () => {
    const task = makeTask({ title: 'Keep' });
    const view = deriveTasks(data([task], [{ opId: '1', taskId: task.id, kind: 'update', patch: { title: undefined, priority: 'high' } }]));
    expect(view.get(task.id)).toMatchObject({ title: 'Keep', priority: 'high' });
  });
});

test('groupByStatus returns all four columns sorted by position then id', () => {
  const a = makeTask({ status: 'done', position: 2 });
  const b = makeTask({ status: 'done', position: 1 });
  const c = makeTask({ status: 'backlog', position: 7 });
  const groups = groupByStatus([a, b, c]);
  expect(Object.keys(groups)).toEqual(['backlog', 'todo', 'in_progress', 'done']);
  expect(groups.done.map((t) => t.id)).toEqual([b.id, a.id]);
  expect(groups.backlog.map((t) => t.id)).toEqual([c.id]);
  expect(groups.todo).toEqual([]);
});
