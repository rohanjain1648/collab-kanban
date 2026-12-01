import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadConfig, type Config } from '../src/config.js';
import { createRuntime, type Runtime } from '../src/runtime.js';

export type TestRuntime = Runtime & { close(): Promise<void>; reset(): Promise<void> };

/** A full server runtime on an in-memory PGlite database, with simulated failures off and no seed. */
export async function makeTestRuntime(overrides: Partial<Config> = {}): Promise<TestRuntime> {
  const config: Config = { ...loadConfig({}), pgliteDir: null, failureRate: 0, seed: false, ...overrides };
  const runtime = await createRuntime(config);
  return {
    ...runtime,
    async reset() {
      await runtime.db.query('TRUNCATE kanban.tasks, kanban.events RESTART IDENTITY');
    },
    async close() {
      runtime.hub.stop();
      runtime.presence.stop();
      await runtime.db.close();
    },
  };
}

export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** Serves an app on a random local port. */
export async function listen(app: RequestListener): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface SseFrame {
  id?: string;
  event?: string;
  data?: string;
  retry?: number;
  comment?: string;
}

/**
 * Reads a text/event-stream until `until(frames)` holds, the server ends the stream, or the timeout passes.
 * `onFrame` runs for each frame as it arrives (e.g. to trigger a write once the stream is ready).
 */
export async function readSse(
  url: string,
  opts: {
    headers?: Record<string, string>;
    until?: (frames: SseFrame[]) => boolean;
    onFrame?: (frame: SseFrame, frames: SseFrame[]) => void | Promise<void>;
    timeoutMs?: number;
  } = {},
): Promise<{ frames: SseFrame[]; ended: boolean; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 3000);
  const frames: SseFrame[] = [];
  let ended = false;
  let status = 0;
  try {
    const res = await fetch(url, { headers: opts.headers, signal: controller.signal });
    status = res.status;
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        ended = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = parseFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        frames.push(frame);
        await opts.onFrame?.(frame, frames);
        if (opts.until?.(frames)) return { frames, ended, status };
      }
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortError')) throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { frames, ended, status };
}

function parseFrame(block: string): SseFrame {
  const frame: SseFrame = {};
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) frame.comment = line.slice(1).trim();
    else if (line.startsWith('id: ')) frame.id = line.slice(4);
    else if (line.startsWith('event: ')) frame.event = line.slice(7);
    else if (line.startsWith('data: ')) frame.data = (frame.data ? `${frame.data}\n` : '') + line.slice(6);
    else if (line.startsWith('retry: ')) frame.retry = Number(line.slice(7));
  }
  return frame;
}
