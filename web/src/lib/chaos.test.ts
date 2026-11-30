import { expect, test, vi } from 'vitest';
import { requestHeaders } from './api';
import { getChaosSettings, setChaosSettings, subscribeChaos } from './chaos';
import { clientId, getDisplayName, setDisplayName } from './identity';

test('chaos settings persist in localStorage and notify subscribers', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeChaos(listener);
  setChaosSettings({ failureRate: 1, latencyMs: 500 });
  expect(getChaosSettings()).toEqual({ failureRate: 1, latencyMs: 500 });
  expect(JSON.parse(localStorage.getItem('kanban.chaos')!)).toEqual({ failureRate: 1, latencyMs: 500 });
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

test('requestHeaders includes chaos headers only when set', () => {
  setChaosSettings({ failureRate: 0.3, latencyMs: 2000 });
  expect(requestHeaders()).toMatchObject({ 'X-Chaos-Failure-Rate': '0.3', 'X-Chaos-Latency-Ms': '2000' });

  setChaosSettings({ failureRate: null, latencyMs: 0 });
  const headers = requestHeaders();
  expect(headers).not.toHaveProperty('X-Chaos-Failure-Rate');
  expect(headers).not.toHaveProperty('X-Chaos-Latency-Ms');
});

test('requestHeaders identifies the tab and URI-encodes the display name', () => {
  setDisplayName('  Zoë Ånström  ');
  expect(getDisplayName()).toBe('Zoë Ånström');
  expect(requestHeaders()).toMatchObject({
    'X-Client-Id': clientId,
    'X-Client-Name': encodeURIComponent('Zoë Ånström'),
  });
});

test('a fresh browser gets a friendly random display name that sticks', () => {
  const name = getDisplayName();
  expect(name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  expect(getDisplayName()).toBe(name);
});
