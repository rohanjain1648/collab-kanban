import { describe, expect, test } from 'vitest';
import { makeTask } from '../test/fixtures';
import { computeDropPosition } from './board-dnd';

const at = (position: number) => makeTask({ status: 'todo', position });

describe('computeDropPosition', () => {
  const a = at(1024);
  const b = at(2048);
  const c = at(3072);
  const column = [a, b, c];
  const ids = column.map((t) => t.id);

  test('drop between two visible neighbours takes their midpoint', () => {
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: 'other', destinationIndex: 1 })).toBe(1536);
  });

  test('drop at the top / bottom of the visible list steps one gap past the neighbour', () => {
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: 'other', destinationIndex: 0 })).toBe(0);
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: 'other', destinationIndex: 3 })).toBe(4096);
  });

  test('reordering within the same column ignores the dragged task when finding neighbours', () => {
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: a.id, destinationIndex: 2 })).toBe(4096);
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: c.id, destinationIndex: 0 })).toBe(0);
    expect(computeDropPosition({ columnTasks: column, visibleIds: ids, draggedId: a.id, destinationIndex: 1 })).toBe(2560);
  });

  test('uses only visible neighbours when filters hide tasks in between', () => {
    expect(computeDropPosition({ columnTasks: column, visibleIds: [a.id, c.id], draggedId: 'other', destinationIndex: 1 })).toBe(2048);
  });

  test('drop into a column whose tasks are all filtered out lands after the last task without colliding', () => {
    expect(
      computeDropPosition({ columnTasks: [at(1024), at(2048)], visibleIds: [], draggedId: 'x', destinationIndex: 0 }),
    ).toBe(3072);
  });

  test('drop into an empty column gets 1024', () => {
    expect(computeDropPosition({ columnTasks: [], visibleIds: [], draggedId: 'x', destinationIndex: 0 })).toBe(1024);
  });
});
