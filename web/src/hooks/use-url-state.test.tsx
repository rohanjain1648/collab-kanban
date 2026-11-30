import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useFilters, useOpenTaskId } from './use-url-state';

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.useRealTimers();
});

test('useFilters starts from the URL', () => {
  window.history.replaceState(null, '', '/?q=login&priority=high&assignee=Diya');
  const { result } = renderHook(() => useFilters());
  expect(result.current[0]).toEqual({ q: 'login', priorities: ['high'], assignees: ['Diya'] });
});

test('useFilters updates state at once but writes the URL once, 250 ms after typing stops', () => {
  vi.useFakeTimers();
  const replace = vi.spyOn(window.history, 'replaceState');
  const { result } = renderHook(() => useFilters());

  for (const q of ['l', 'lo', 'log']) {
    act(() => result.current[1]({ q, priorities: [], assignees: [] }));
    act(() => vi.advanceTimersByTime(100));
  }
  expect(result.current[0].q).toBe('log');
  expect(window.location.search).toBe('');

  act(() => vi.advanceTimersByTime(150));
  expect(window.location.search).toBe('?q=log');
  expect(replace).toHaveBeenCalledTimes(1);
  replace.mockRestore();
});

test('useFilters follows back/forward navigation', () => {
  const { result } = renderHook(() => useFilters());
  act(() => {
    window.history.pushState(null, '', '/?q=other&priority=low');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(result.current[0]).toEqual({ q: 'other', priorities: ['low'], assignees: [] });
});

test('useOpenTaskId pushes ?task= and going back clears it', async () => {
  window.history.replaceState(null, '', '/?q=fix');
  const { result } = renderHook(() => useOpenTaskId());
  expect(result.current[0]).toBeNull();

  act(() => result.current[1]('task-1'));
  expect(result.current[0]).toBe('task-1');
  expect(new URLSearchParams(window.location.search).get('task')).toBe('task-1');
  expect(new URLSearchParams(window.location.search).get('q')).toBe('fix');

  act(() => window.history.back());
  await waitFor(() => expect(result.current[0]).toBeNull());
  expect(window.location.search).toBe('?q=fix');
});

test('closing a deep-linked task removes the param without leaving the page', () => {
  window.history.replaceState(null, '', '/?task=deep&q=x');
  const { result } = renderHook(() => useOpenTaskId());
  expect(result.current[0]).toBe('deep');
  act(() => result.current[1](null));
  expect(result.current[0]).toBeNull();
  expect(window.location.search).toBe('?q=x');
});
