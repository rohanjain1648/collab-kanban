import { expect, test } from 'vitest';
import { colorFor, initials, timeAgo } from './format';

test('initials take the first letters of the first two words', () => {
  expect(initials('Diya Sen')).toBe('DS');
  expect(initials('  aarav  shah kumar ')).toBe('AS');
  expect(initials('Kabir')).toBe('KA');
  expect(initials('')).toBe('?');
});

test('colorFor is stable per name', () => {
  expect(colorFor('Diya Sen')).toBe(colorFor('Diya Sen'));
  expect(colorFor('Diya Sen')).toMatch(/^#[0-9a-f]{6}$/i);
});

test('timeAgo reads naturally', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  expect(timeAgo('2026-11-30T11:59:40.000Z', now)).toBe('just now');
  expect(timeAgo('2026-11-30T11:55:00.000Z', now)).toBe('5 min ago');
  expect(timeAgo('2026-11-30T09:00:00.000Z', now)).toBe('3 h ago');
  expect(timeAgo('2026-11-28T12:00:00.000Z', now)).toBe('2 d ago');
});
