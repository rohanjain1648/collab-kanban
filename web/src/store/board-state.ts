import { TASK_STATUSES, type TaskStatus } from '@shared/constants';
import { compareTasks } from '@shared/position';
import type { TaskPatch } from '@shared/schemas';
import type { Task } from '@shared/types';

/** An optimistic change that has been shown to the user but not yet confirmed by the server. */
export type PendingOp = { opId: string; taskId: string } & (
  | { kind: 'create'; task: Task }
  | { kind: 'update'; patch: TaskPatch }
  | { kind: 'delete' }
);

/**
 * Board state as two layers:
 * - confirmed: the last server truth we know of (board fetch, API responses, live events);
 * - pending: in-flight optimistic ops, in the order the user made them.
 * What the user sees is the pending ops folded over the confirmed tasks (deriveTasks).
 */
export interface BoardData {
  confirmed: ReadonlyMap<string, Task>;
  /** Ids known to be deleted on the server; late events for them are ignored. */
  tombstones: ReadonlySet<string>;
  pending: readonly PendingOp[];
}

export const EMPTY_BOARD: BoardData = { confirmed: new Map(), tombstones: new Set(), pending: [] };

/** Accepts a server copy of a task only if it is newer than what we have (updatedAt is the version). */
export function mergeServerTask(data: BoardData, task: Task): BoardData {
  if (data.tombstones.has(task.id)) return data;
  const current = data.confirmed.get(task.id);
  if (current && Date.parse(current.updatedAt) >= Date.parse(task.updatedAt)) return data;
  const confirmed = new Map(data.confirmed);
  confirmed.set(task.id, task);
  return { ...data, confirmed };
}

export function removeServerTask(data: BoardData, id: string): BoardData {
  const confirmed = new Map(data.confirmed);
  confirmed.delete(id);
  const tombstones = new Set(data.tombstones);
  tombstones.add(id);
  return { ...data, confirmed, tombstones };
}

function definedFields(patch: TaskPatch): Partial<Task> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<Task>;
}

/** The tasks the user sees: confirmed state with every pending op applied on top. */
export function deriveTasks(data: BoardData): Map<string, Task> {
  const tasks = new Map(data.confirmed);
  for (const op of data.pending) {
    switch (op.kind) {
      case 'create':
        if (!tasks.has(op.taskId) && !data.tombstones.has(op.taskId)) tasks.set(op.taskId, op.task);
        break;
      case 'update': {
        const task = tasks.get(op.taskId);
        if (task) tasks.set(op.taskId, { ...task, ...definedFields(op.patch) });
        break;
      }
      case 'delete':
        tasks.delete(op.taskId);
        break;
    }
  }
  return tasks;
}

export function groupByStatus(tasks: Iterable<Task>): Record<TaskStatus, Task[]> {
  const groups = Object.fromEntries(TASK_STATUSES.map((status) => [status, [] as Task[]])) as Record<
    TaskStatus,
    Task[]
  >;
  for (const task of tasks) groups[task.status]?.push(task);
  for (const status of TASK_STATUSES) groups[status].sort(compareTasks);
  return groups;
}
