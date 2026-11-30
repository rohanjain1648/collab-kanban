import { expect, test } from 'vitest';
import { hasConflict, isDirty } from './drawer-draft';

test('isDirty: only a draft that differs from where editing started', () => {
  expect(isDirty(undefined)).toBe(false);
  expect(isDirty({ value: 'a', base: 'a' })).toBe(false);
  expect(isDirty({ value: 'ab', base: 'a' })).toBe(true);
});

test('hasConflict: my unsaved text vs. a server value that moved on', () => {
  expect(hasConflict(undefined, 'theirs')).toBe(false);
  expect(hasConflict({ value: 'a', base: 'a' }, 'theirs')).toBe(false);
  expect(hasConflict({ value: 'mine', base: 'a' }, 'a')).toBe(false);
  expect(hasConflict({ value: 'mine', base: 'a' }, 'theirs')).toBe(true);
  expect(hasConflict({ value: 'same', base: 'a' }, 'same')).toBe(false);
});
