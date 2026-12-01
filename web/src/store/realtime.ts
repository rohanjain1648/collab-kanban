import type { BoardEvent } from '@shared/types';
import type { Presence } from '@shared/types';
import { clientId, getDisplayName } from '../lib/identity';
import type { BoardStore } from './board-store';

/** The subset of EventSource this module uses (so tests can supply a fake). */
export interface EventSourceLike {
  readyState: number;
  onopen: ((e: Event) => void) | null;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: Event) => void) | null;
  addEventListener(type: string, fn: (e: MessageEvent) => void): void;
  close(): void;
}

const CLOSED = 2;
/** Consecutive failed reopen attempts after which the badge says "offline" rather than "reconnecting". */
const OFFLINE_AFTER = 3;

/**
 * Keeps the board subscribed to GET /api/events.
 *
 * While the browser's own EventSource retries, it resends Last-Event-ID and the server replays what
 * was missed. If the stream is closed for good (the server answered with an error), we reopen it
 * ourselves with ?since=<latest cursor>, backing off between attempts.
 */
export function connectRealtime(opts: {
  store: BoardStore;
  url?: string;
  createEventSource?: (url: string) => EventSourceLike;
  backoffMs?: number[];
}): { close(): void } {
  const { store } = opts;
  const url = opts.url ?? '/api/events';
  const createEventSource = opts.createEventSource ?? ((target: string) => new EventSource(target));
  const backoff = opts.backoffMs ?? [1000, 2000, 5000, 10000, 15000];

  let source: EventSourceLike | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let closed = false;

  function open(): void {
    retryTimer = null;
    if (closed) return;
    const params = new URLSearchParams({ clientId, name: getDisplayName() });
    const cursor = store.getSnapshot().cursor;
    if (cursor) params.set('since', cursor);

    const es = createEventSource(`${url}?${params.toString()}`);
    source = es;
    if (failures === 0) store.setConnection('connecting');

    es.onopen = () => {
      failures = 0;
      store.setConnection('live');
    };
    es.onmessage = (message) => {
      let event: BoardEvent;
      try {
        event = JSON.parse(String(message.data)) as BoardEvent;
      } catch {
        return;
      }
      store.applyEvent(event, message.lastEventId);
    };
    es.addEventListener('presence', (message) => {
      try {
        store.setPresence(JSON.parse(String(message.data)) as Presence[]);
      } catch {
        // Ignore a malformed presence list; the next one replaces it.
      }
    });
    es.addEventListener('resync', () => {
      void store.resync();
    });
    es.onerror = () => {
      if (closed || source !== es) return;
      if (es.readyState === CLOSED) {
        es.close();
        source = null;
        scheduleReopen();
      } else {
        store.setConnection('reconnecting');
      }
    };
  }

  function scheduleReopen(): void {
    failures += 1;
    store.setConnection(failures >= OFFLINE_AFTER ? 'offline' : 'reconnecting');
    const delay = backoff[Math.min(failures - 1, backoff.length - 1)] ?? 1000;
    retryTimer = setTimeout(open, delay);
  }

  function reconnectNow(): void {
    if (closed || source) return;
    if (retryTimer) clearTimeout(retryTimer);
    open();
  }

  if (typeof window !== 'undefined') window.addEventListener('online', reconnectNow);
  open();

  return {
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      source?.close();
      source = null;
      if (typeof window !== 'undefined') window.removeEventListener('online', reconnectNow);
    },
  };
}
