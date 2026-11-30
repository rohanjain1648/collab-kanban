import { describe, expect, test } from 'vitest';
import { makeTask } from '../test/fixtures';
import { EMPTY_FILTERS, isFiltering, matchesFilters, parseFilters, writeFilters, type Filters } from './filters';

describe('URL round trip', () => {
  test('round-trips filters through the URL, keeping ?task', () => {
    const filters: Filters = { q: 'login bug', priorities: ['high', 'low'], assignees: ['Diya Sen'] };
    const search = writeFilters('?task=abc', filters);
    expect(new URLSearchParams(search).get('task')).toBe('abc');
    expect(parseFilters(search)).toEqual(filters);
  });

  test('assignee names with spaces, commas, apostrophes, non-ASCII and Unassigned survive the round trip', () => {
    const filters: Filters = { q: '', priorities: [], assignees: ["O'Brien, Jr.", 'Zoë Ånström', 'आरव', ''] };
    expect(parseFilters(writeFilters('?task=1', filters))).toEqual(filters);
  });

  test('ignores unknown priorities, dedupes and trims q', () => {
    expect(parseFilters('?q=%20login%20&priority=urgent&priority=high&priority=high')).toEqual({
      q: 'login',
      priorities: ['high'],
      assignees: [],
    });
  });

  test('empty filters remove their params', () => {
    expect(writeFilters('?q=x&priority=low&assignee=Diya&task=1', EMPTY_FILTERS)).toBe('?task=1');
    expect(writeFilters('?q=x', EMPTY_FILTERS)).toBe('');
  });
});

describe('matchesFilters', () => {
  const task = makeTask({ title: 'Fix C++ (beta) build', priority: 'high', assignee: 'Diya Sen' });

  test('matches search text literally and case-insensitively, including regex characters', () => {
    expect(matchesFilters(task, { ...EMPTY_FILTERS, q: 'c++ (' })).toBe(true);
    expect(matchesFilters(task, { ...EMPTY_FILTERS, q: '.*' })).toBe(false);
    expect(matchesFilters(task, { ...EMPTY_FILTERS, q: '  BUILD ' })).toBe(true);
  });

  test('search, priority and assignee filters combine (AND across, OR within)', () => {
    expect(matchesFilters(task, { q: 'fix', priorities: ['low', 'high'], assignees: ['Kabir', 'Diya Sen'] })).toBe(true);
    expect(matchesFilters(task, { q: 'fix', priorities: ['low'], assignees: ['Diya Sen'] })).toBe(false);
    expect(matchesFilters(task, { q: 'fix', priorities: ['high'], assignees: ['Kabir'] })).toBe(false);
    expect(matchesFilters(task, { q: 'nope', priorities: ['high'], assignees: ['Diya Sen'] })).toBe(false);
  });

  test('the empty assignee value selects unassigned tasks', () => {
    const unassigned = makeTask({ assignee: '' });
    expect(matchesFilters(unassigned, { ...EMPTY_FILTERS, assignees: [''] })).toBe(true);
    expect(matchesFilters(task, { ...EMPTY_FILTERS, assignees: [''] })).toBe(false);
  });

  test('no filters match everything', () => {
    expect(matchesFilters(task, EMPTY_FILTERS)).toBe(true);
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, q: '   ' })).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, assignees: [''] })).toBe(true);
  });
});
