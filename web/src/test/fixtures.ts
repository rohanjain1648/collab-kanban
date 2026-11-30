import type { BoardEvent, Task, TaskField } from '@shared/types';
import type { ApiClient, CreateTaskRequest } from '../lib/api';
import type { TaskPatch } from '@shared/schemas';

let counter = 0;

/** A task with sensible defaults; ids are valid UUIDs so they pass shared validation. */
export function makeTask(overrides: Partial<Task> = {}): Task {
  counter++;
  const suffix = String(counter).padStart(12, '0');
  return {
    id: `00000000-0000-4000-8000-${suffix}`,
    title: `Task ${counter}`,
    description: '',
    priority: 'medium',
    assignee: '',
    status: 'todo',
    position: counter * 1024,
    updatedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  };
}

export function later(task: Task, ms = 1000): string {
  return new Date(Date.parse(task.updatedAt) + ms).toISOString();
}

export function updatedEvent(
  task: Task,
  changed: TaskField[],
  clientId: string | null = 'other-tab',
  name: string | null = 'Diya',
): BoardEvent {
  return { type: 'task.updated', task, changed, actor: { clientId, name } };
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Call =
  | { method: 'getBoard'; args: []; d: Deferred<unknown> }
  | { method: 'createTask'; args: [CreateTaskRequest]; d: Deferred<unknown> }
  | { method: 'updateTask'; args: [string, TaskPatch]; d: Deferred<unknown> }
  | { method: 'deleteTask'; args: [string]; d: Deferred<unknown> };

/** An ApiClient whose every call stays pending until the test resolves or rejects it. */
export class FakeApi implements ApiClient {
  calls: Call[] = [];

  getBoard() {
    const d = deferred<unknown>();
    this.calls.push({ method: 'getBoard', args: [], d });
    return d.promise as ReturnType<ApiClient['getBoard']>;
  }

  createTask(request: CreateTaskRequest) {
    const d = deferred<unknown>();
    this.calls.push({ method: 'createTask', args: [request], d });
    return d.promise as Promise<Task>;
  }

  updateTask(id: string, patch: TaskPatch) {
    const d = deferred<unknown>();
    this.calls.push({ method: 'updateTask', args: [id, patch], d });
    return d.promise as Promise<Task>;
  }

  deleteTask(id: string) {
    const d = deferred<unknown>();
    this.calls.push({ method: 'deleteTask', args: [id], d });
    return d.promise as Promise<void>;
  }

  last(method: Call['method']): Call {
    const call = [...this.calls].reverse().find((c) => c.method === method);
    if (!call) throw new Error(`no ${method} call`);
    return call;
  }

  count(method: Call['method']): number {
    return this.calls.filter((c) => c.method === method).length;
  }
}

/** Lets queued promise callbacks (request chains) run. */
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
