import type { Presence } from '../../../shared/types.js';
import type { Db } from '../db/client.js';

/**
 * Who is online. Each open stream keeps a row in kanban.presence fresh (on connect and every
 * heartbeat) and removes it on close; rows not refreshed within ttlMs count as gone, so an
 * instance that dies without cleaning up stops listing its tabs. Because the list lives in the
 * database, tabs connected to other serverless instances are seen too (within one poll).
 */
export class PresenceTracker {
  private readonly listeners = new Set<(list: Presence[]) => void>();
  private current: Presence[] = [];
  private lastKey = '';
  private timer: NodeJS.Timeout | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly opts: { db: Db; pollMs: number; ttlMs: number }) {}

  async join(presence: Presence): Promise<void> {
    await this.touch(presence);
    await this.refresh();
  }

  async touch(presence: Presence): Promise<void> {
    await this.opts.db.query(
      `INSERT INTO kanban.presence (client_id, name, last_seen) VALUES ($1, $2, now())
       ON CONFLICT (client_id) DO UPDATE SET name = EXCLUDED.name, last_seen = now()`,
      [presence.clientId, presence.name],
    );
  }

  async leave(clientId: string): Promise<void> {
    await this.opts.db.query('DELETE FROM kanban.presence WHERE client_id = $1', [clientId]);
    await this.refresh();
  }

  /** Calls `listener` with the current list now and whenever it changes. */
  subscribe(listener: (list: Presence[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.current);
    if (!this.timer) {
      this.timer = setInterval(() => void this.refresh(), this.opts.pollMs);
      this.timer.unref();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  /** Re-reads the list and notifies subscribers if it changed. Overlapping calls share one read. */
  refresh(): Promise<void> {
    this.refreshing ??= this.read().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  stop(): void {
    this.listeners.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async read(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - this.opts.ttlMs).toISOString();
      await this.opts.db.query('DELETE FROM kanban.presence WHERE last_seen < $1', [cutoff]);
      const { rows } = await this.opts.db.query<{ client_id: string; name: string }>(
        'SELECT client_id, name FROM kanban.presence ORDER BY last_seen, client_id',
      );
      const list = rows.map((row) => ({ clientId: row.client_id, name: row.name }));
      const key = JSON.stringify(list);
      if (key === this.lastKey) return;
      this.lastKey = key;
      this.current = list;
      for (const listener of this.listeners) listener(list);
    } catch (error) {
      console.error('[presence] refresh failed:', error instanceof Error ? error.message : error);
    }
  }
}
