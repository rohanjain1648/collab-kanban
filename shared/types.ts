import type { Priority, TaskStatus } from './constants.js';

/** The task shape from the brief. `status` is narrowed to the four column ids. */
export interface Task {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: TaskStatus;
  /** Order within the column (fractional; lower comes first). */
  position: number;
  /** ISO timestamp assigned by the server; strictly increases on every change to the task. */
  updatedAt: string;
}

export type TaskField = Exclude<keyof Task, 'id' | 'updatedAt'>;

export interface Column {
  id: TaskStatus;
  title: string;
}

export interface BoardResponse {
  columns: Column[];
  tasks: Task[];
  /** Resume point for GET /api/events?since=…, read before the task snapshot. */
  cursor: string;
}

/** Who made a change, as reported by the X-Client-Id / X-Client-Name request headers. */
export interface Actor {
  clientId: string | null;
  name: string | null;
}

export type BoardEvent =
  | { type: 'task.created'; task: Task; actor: Actor }
  | { type: 'task.updated'; task: Task; changed: TaskField[]; actor: Actor }
  | { type: 'task.deleted'; taskId: string; actor: Actor };

/** A browser tab currently connected to the live stream (sent as `event: presence`). */
export interface Presence {
  clientId: string;
  name: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
