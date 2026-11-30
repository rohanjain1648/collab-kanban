import type { Priority, TaskStatus } from '@shared/constants';
import type { TaskPatch } from '@shared/schemas';
import type { ApiErrorBody, BoardResponse, Task } from '@shared/types';
import { getChaosSettings } from './chaos';
import { clientId, getDisplayName } from './identity';

/** A failed API call. `status` 0 means the server was never reached (network error or timeout). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface CreateTaskRequest {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: TaskStatus;
  position: number;
}

export interface ApiClient {
  getBoard(): Promise<BoardResponse>;
  createTask(request: CreateTaskRequest): Promise<Task>;
  updateTask(id: string, patch: TaskPatch): Promise<Task>;
  deleteTask(id: string): Promise<void>;
}

/** Headers sent with every request: who is calling, plus the demo chaos overrides when set. */
export function requestHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Client-Id': clientId,
    // Header values must be Latin-1; the server decodes this.
    'X-Client-Name': encodeURIComponent(getDisplayName()),
  };
  const chaos = getChaosSettings();
  if (chaos.failureRate !== null) headers['X-Chaos-Failure-Rate'] = String(chaos.failureRate);
  if (chaos.latencyMs > 0) headers['X-Chaos-Latency-Ms'] = String(chaos.latencyMs);
  return headers;
}

export function createApiClient(
  opts: {
    baseUrl?: string;
    fetch?: typeof fetch;
    headers?: () => Record<string, string>;
    timeoutMs?: number;
  } = {},
): ApiClient {
  const baseUrl = opts.baseUrl ?? '';
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ApiError(0, 'NETWORK_ERROR', 'The server took too long to respond.'));
      }, timeoutMs);
    });

    let response: Response;
    let text: string;
    try {
      const exchange = (async () => {
        const res = await doFetch(baseUrl + path, {
          method,
          headers: {
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...opts.headers?.(),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
        return { res, text: await res.text() };
      })();
      ({ res: response, text } = await Promise.race([exchange, timeout]));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection.');
    } finally {
      clearTimeout(timer);
    }

    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }

    if (!response.ok) {
      const error = (payload as Partial<ApiErrorBody> | undefined)?.error;
      throw new ApiError(
        response.status,
        error?.code ?? `HTTP_${response.status}`,
        error?.message ?? `Request failed with status ${response.status}.`,
      );
    }
    return payload as T;
  }

  return {
    getBoard: () => request<BoardResponse>('GET', '/api/board'),
    createTask: (body) => request<Task>('POST', '/api/tasks', body),
    updateTask: (id, patch) => request<Task>('PATCH', `/api/tasks/${encodeURIComponent(id)}`, patch),
    deleteTask: (id) => request<void>('DELETE', `/api/tasks/${encodeURIComponent(id)}`),
  };
}
