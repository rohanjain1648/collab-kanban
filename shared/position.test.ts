import { expect, test } from 'vitest';
import { compareTasks, needsRebalance, positionBetween } from './position.js';

test('positionBetween with no neighbours starts at one gap', () => {
  expect(positionBetween(undefined, undefined)).toBe(1024);
});

test('positionBetween at the top steps one gap above the next task', () => {
  expect(positionBetween(undefined, 1024)).toBe(0);
});

test('positionBetween at the bottom steps one gap below the previous task', () => {
  expect(positionBetween(2048, undefined)).toBe(3072);
});

test('positionBetween between two tasks takes the midpoint', () => {
  expect(positionBetween(1024, 2048)).toBe(1536);
});

test('needsRebalance flags neighbours closer than 1e-6 and ties', () => {
  expect(needsRebalance([1, 1 + 1e-7])).toBe(true);
  expect(needsRebalance([5, 5])).toBe(true);
  expect(needsRebalance([1, 2, 3])).toBe(false);
  expect(needsRebalance([])).toBe(false);
});

test('compareTasks orders by position, then id', () => {
  const tasks = [
    { id: 'b', position: 1 },
    { id: 'a', position: 1 },
    { id: 'c', position: 0 },
  ];
  expect(tasks.sort(compareTasks).map((t) => t.id)).toEqual(['c', 'a', 'b']);
});
