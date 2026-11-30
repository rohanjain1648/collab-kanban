/**
 * Demo controls for the simulated API failures: lets a reviewer force failures (to watch a rollback)
 * or turn them off, per browser. Sent to the server as X-Chaos-* request headers.
 */
export interface ChaosSettings {
  /** 0..1, or null to use the server's default failure rate. */
  failureRate: number | null;
  /** Extra latency per request in milliseconds. */
  latencyMs: number;
}

const KEY = 'kanban.chaos';
const DEFAULTS: ChaosSettings = { failureRate: null, latencyMs: 0 };
const listeners = new Set<() => void>();

function sanitize(value: Partial<ChaosSettings> | null | undefined): ChaosSettings {
  const rate = value?.failureRate;
  const latency = value?.latencyMs;
  return {
    failureRate: typeof rate === 'number' && rate >= 0 && rate <= 1 ? rate : null,
    latencyMs: typeof latency === 'number' && latency >= 0 && latency <= 10_000 ? latency : 0,
  };
}

function load(): ChaosSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw) as Partial<ChaosSettings>) : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let current: ChaosSettings = load();

export function getChaosSettings(): ChaosSettings {
  return current;
}

export function setChaosSettings(next: ChaosSettings): void {
  current = sanitize(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable: keep the setting for this page load only.
  }
  for (const listener of listeners) listener();
}

export function subscribeChaos(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
