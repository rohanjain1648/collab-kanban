import { expect, test } from 'vitest';
import { formatCursor, parseCursor } from './cursor.js';

test('formatCursor joins epoch and event id with a dot', () => {
  expect(formatCursor('ab12', 7)).toBe('ab12.7');
});

test('parseCursor reads back what formatCursor wrote', () => {
  expect(parseCursor('ab12.7')).toEqual({ epoch: 'ab12', eventId: 7 });
  expect(parseCursor(formatCursor('3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b', 0))).toEqual({
    epoch: '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b',
    eventId: 0,
  });
});

test.each(['', null, undefined, 'junk', 'ab12.-1', 'ab12.x', '.5', 'ab12.1.2', 'ab12.1e3'])(
  'parseCursor(%j) is null',
  (bad) => {
    expect(parseCursor(bad)).toBeNull();
  },
);
