import type { Task } from '@shared/types';
import { describe, expect, test, vi } from 'vitest';
import { ApiError, createApiClient, type CreateTaskRequest } from './api';

const task: Task = {
  id: '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b',
  title: 'Fix login',
  description: '',
  priority: 'high',
  assignee: 'Diya',
  status: 'todo',
  position: 1024,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('createApiClient', () => {
  test('sends JSON with request headers and returns the parsed task', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json(201, task));
    const api = createApiClient({ fetch: fetchMock as typeof fetch, headers: () => ({ 'X-Client-Id': 'tab-1' }) });
    const request: CreateTaskRequest = {
      id: task.id,
      title: task.title,
      description: '',
      priority: 'high',
      assignee: 'Diya',
      status: 'todo',
      position: 1024,
    };

    await expect(api.createTask(request)).resolves.toEqual(task);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/tasks');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ 'X-Client-Id': 'tab-1', 'Content-Type': 'application/json' });
    expect(JSON.parse(init?.body as string)).toEqual(request);
  });

  test('updateTask sends PATCH to the encoded task URL', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json(200, task));
    const api = createApiClient({ fetch: fetchMock as typeof fetch });
    await api.updateTask(task.id, { status: 'done' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/tasks/${task.id}`);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PATCH');
  });

  test('maps an error body to ApiError(status, code, message)', async () => {
    const api = createApiClient({
      fetch: (async () => json(503, { error: { code: 'SIMULATED_FAILURE', message: 'boom' } })) as typeof fetch,
    });
    const error = await api.getBoard().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, code: 'SIMULATED_FAILURE', message: 'boom' });
  });

  test('maps a non-JSON error to code HTTP_<status>', async () => {
    const api = createApiClient({ fetch: (async () => new Response('Bad gateway', { status: 502 })) as typeof fetch });
    await expect(api.getBoard()).rejects.toMatchObject({ status: 502, code: 'HTTP_502' });
  });

  test('maps a network failure to ApiError status 0 NETWORK_ERROR', async () => {
    const api = createApiClient({
      fetch: (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch,
    });
    await expect(api.deleteTask(task.id)).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  test('maps a timeout to ApiError status 0 NETWORK_ERROR', async () => {
    const api = createApiClient({ fetch: (() => new Promise(() => {})) as typeof fetch, timeoutMs: 10 });
    await expect(api.getBoard()).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  test('deleteTask resolves on 204', async () => {
    const api = createApiClient({ fetch: (async () => new Response(null, { status: 204 })) as typeof fetch });
    await expect(api.deleteTask(task.id)).resolves.toBeUndefined();
  });
});
