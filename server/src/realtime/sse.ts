import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { formatCursor, parseCursor } from '../../../shared/cursor.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { eventBounds } from '../tasks/repository.js';
import type { EventHub, HubClient } from './hub.js';

export interface EventsHandlerDeps {
  db: Db;
  hub: EventHub;
  epoch: string;
  config: Pick<Config, 'sseMaxMs' | 'heartbeatMs'>;
}

/**
 * GET /api/events: a resumable Server-Sent Events stream of board events.
 *
 * Resume point: the Last-Event-ID header (sent by EventSource on reconnect), else ?since=.
 * A cursor from another database epoch, or older than the retained events, gets `event: resync`
 * (the client refetches the board) and the stream continues from the current head.
 * Wire format: `retry`, [`event: resync`], `event: ready` (carrying the cursor as its id),
 * then one `id: <cursor>` + `data: <BoardEvent JSON>` message per event, and `: ping` heartbeats.
 */
export function eventsHandler(deps: EventsHandlerDeps): RequestHandler {
  return async (req, res) => {
    const since = typeof req.query.since === 'string' ? req.query.since : undefined;
    const requested = req.get('last-event-id') || since;
    const { minId, maxId } = await eventBounds(deps.db);

    let start = maxId;
    let resync = false;
    if (requested) {
      const cursor = parseCursor(requested);
      const replayable =
        cursor !== null &&
        cursor.epoch === deps.epoch &&
        cursor.eventId <= maxId &&
        (minId === null || cursor.eventId >= minId - 1);
      if (replayable) start = cursor.eventId;
      else resync = true;
    }

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const write = (chunk: string) => {
      if (!res.writableEnded && !res.destroyed) res.write(chunk);
    };

    write('retry: 1500\n\n');
    if (resync) write('event: resync\ndata: {}\n\n');
    // The id on `ready` updates EventSource.lastEventId, so the next reconnect resumes from here.
    write(`id: ${formatCursor(deps.epoch, start)}\nevent: ready\ndata: ${JSON.stringify({ cursor: formatCursor(deps.epoch, start) })}\n\n`);

    const client: HubClient = {
      id: randomUUID(),
      cursor: start,
      deliver(eventId, event) {
        write(`id: ${formatCursor(deps.epoch, eventId)}\ndata: ${JSON.stringify(event)}\n\n`);
      },
    };
    const unregister = deps.hub.register(client);

    const heartbeat = setInterval(() => write(': ping\n\n'), deps.config.heartbeatMs);
    const lifetime =
      deps.config.sseMaxMs > 0
        ? setTimeout(() => {
            cleanup();
            res.end();
          }, deps.config.sseMaxMs)
        : null;

    let cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      if (lifetime) clearTimeout(lifetime);
      unregister();
    }
    res.on('close', cleanup);
  };
}
