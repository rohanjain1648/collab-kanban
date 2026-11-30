import type { BoardEvent } from '../../../shared/types.js';
import type { Db } from '../db/client.js';
import { readEvents } from '../tasks/repository.js';

/** One open event stream. `cursor` is the id of the last event it has been sent. */
export interface HubClient {
  readonly id: string;
  cursor: number;
  deliver(eventId: number, event: BoardEvent): void;
}

/**
 * Tails the events table for the streams connected to this instance.
 *
 * Wakes immediately when this instance commits a write (notify) and also polls, so events
 * written by other instances (serverless fan-out) arrive within one poll interval. Replay for a
 * reconnecting client and live delivery are the same code path: each client simply receives
 * every event after its own cursor.
 */
export class EventHub {
  private readonly clients = new Set<HubClient>();
  private readonly batchSize: number;
  private pollTimer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private scheduled = false;

  constructor(private readonly opts: { db: Db; pollMs: number; batchSize?: number }) {
    this.batchSize = opts.batchSize ?? 200;
  }

  get size(): number {
    return this.clients.size;
  }

  register(client: HubClient): () => void {
    this.clients.add(client);
    this.startPolling();
    this.notify();
    return () => this.unregister(client);
  }

  /** Schedules a tick soon; several notifications in a row collapse into one. */
  notify(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.tick();
    });
  }

  /** Delivers every event each client has not seen yet. Single-flight: overlapping calls queue one re-run. */
  tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.drain();
        } while (this.again);
      } catch (error) {
        console.error('[hub] failed to read events:', error instanceof Error ? error.message : error);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  stop(): void {
    this.clients.clear();
    this.stopPolling();
  }

  private unregister(client: HubClient): void {
    this.clients.delete(client);
    if (this.clients.size === 0) this.stopPolling();
  }

  private async drain(): Promise<void> {
    while (this.clients.size > 0) {
      const from = Math.min(...Array.from(this.clients, (client) => client.cursor));
      const rows = await readEvents(this.opts.db, from, this.batchSize);
      for (const row of rows) {
        for (const client of this.clients) {
          if (row.id <= client.cursor) continue;
          client.cursor = row.id;
          try {
            client.deliver(row.id, row.event);
          } catch {
            this.unregister(client);
          }
        }
      }
      if (rows.length < this.batchSize) return;
    }
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => void this.tick(), this.opts.pollMs);
    this.pollTimer.unref();
  }

  private stopPolling(): void {
    if (!this.pollTimer) return;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
  }
}
