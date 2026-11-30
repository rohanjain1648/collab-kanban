import { randomUUID } from 'node:crypto';
import { COLUMNS, LIMITS, POSITION_GAP, TASK_FIELDS, type TaskStatus } from '../../../shared/constants.js';
import { formatCursor } from '../../../shared/cursor.js';
import { needsRebalance, positionBetween } from '../../../shared/position.js';
import type { CreateTaskData, TaskPatch } from '../../../shared/schemas.js';
import type { Actor, BoardEvent, BoardResponse, Task, TaskField } from '../../../shared/types.js';
import type { Db, Queryable } from '../db/client.js';
import { HttpError } from '../http/errors.js';
import {
  appendEvent,
  columnPositions,
  countTasks,
  deleteTaskRow,
  eventBounds,
  getEpoch,
  getTask,
  insertTask,
  listTasks,
  minPosition,
  updateTaskRow,
} from './repository.js';

/** Taken by every write so event ids commit in id order (a tailing reader never skips a gap). */
const WRITE_LOCK = 72310001;
const SYSTEM_ACTOR: Actor = { clientId: null, name: null };

/** Server-assigned version: now, but always at least 1 ms after the task's previous updatedAt. */
export function nextUpdatedAt(previous: string | null, now: number = Date.now()): string {
  const floor = previous ? Date.parse(previous) + 1 : Number.NEGATIVE_INFINITY;
  return new Date(Math.max(now, floor)).toISOString();
}

function taskNotFound(id: string): HttpError {
  return new HttpError(404, 'TASK_NOT_FOUND', `Task ${id} does not exist (it may have been deleted).`);
}

async function topPosition(q: Queryable, status: TaskStatus): Promise<number> {
  return positionBetween(undefined, await minPosition(q, status));
}

export class BoardService {
  private epoch: string | null = null;

  constructor(
    private readonly db: Db,
    private readonly onCommitted: () => void = () => {},
  ) {}

  async getBoard(): Promise<BoardResponse> {
    this.epoch ??= await getEpoch(this.db);
    // Read the cursor before the tasks: an event committed between the two reads is then
    // replayed to the client (and applied idempotently) instead of being missed.
    const { maxId } = await eventBounds(this.db);
    const tasks = await listTasks(this.db);
    return { columns: COLUMNS.map((column) => ({ ...column })), tasks, cursor: formatCursor(this.epoch, maxId) };
  }

  async createTask(input: CreateTaskData, actor: Actor): Promise<{ task: Task; created: boolean }> {
    return this.write(async (tx, events) => {
      if (input.id) {
        const existing = await getTask(tx, input.id);
        if (existing) return { task: existing, created: false };
      }
      if ((await countTasks(tx)) >= LIMITS.maxTasks) {
        throw new HttpError(409, 'BOARD_FULL', `The board is limited to ${LIMITS.maxTasks} tasks.`);
      }
      const task: Task = {
        id: input.id ?? randomUUID(),
        title: input.title,
        description: input.description,
        priority: input.priority,
        assignee: input.assignee,
        status: input.status,
        position: input.position ?? (await topPosition(tx, input.status)),
        updatedAt: nextUpdatedAt(null),
      };
      await insertTask(tx, task);
      events.push({ type: 'task.created', task, actor });
      const renumbered = await this.rebalanceIfNeeded(tx, task.status, events);
      return { task: renumbered.get(task.id) ?? task, created: true };
    });
  }

  async updateTask(id: string, patch: TaskPatch, actor: Actor): Promise<Task> {
    return this.write(async (tx, events) => {
      const current = await getTask(tx, id, { forUpdate: true });
      if (!current) throw taskNotFound(id);

      const next: Task = { ...current };
      const changed: TaskField[] = [];
      for (const field of TASK_FIELDS) {
        const value = patch[field];
        if (value === undefined || value === current[field]) continue;
        Object.assign(next, { [field]: value });
        changed.push(field);
      }
      // A status change without an explicit position lands at the top of the new column.
      if (changed.includes('status') && patch.position === undefined) {
        next.position = await topPosition(tx, next.status);
        changed.push('position');
      }
      if (changed.length === 0) return current;

      next.updatedAt = nextUpdatedAt(current.updatedAt);
      await updateTaskRow(tx, next);
      events.push({ type: 'task.updated', task: next, changed, actor });
      const renumbered = await this.rebalanceIfNeeded(tx, next.status, events);
      return renumbered.get(id) ?? next;
    });
  }

  async deleteTask(id: string, actor: Actor): Promise<void> {
    await this.write(async (tx, events) => {
      if (!(await deleteTaskRow(tx, id))) throw taskNotFound(id);
      events.push({ type: 'task.deleted', taskId: id, actor });
    });
  }

  /** Runs a write in one serialized transaction, appends its events, and notifies after commit. */
  private async write<T>(fn: (tx: Queryable, events: BoardEvent[]) => Promise<T>): Promise<T> {
    const events: BoardEvent[] = [];
    const result = await this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [WRITE_LOCK]);
      const value = await fn(tx, events);
      for (const event of events) await appendEvent(tx, event);
      return value;
    });
    if (events.length > 0) this.onCommitted();
    return result;
  }

  /** Renumbers a column whose neighbours got too close to bisect, recording one event per moved task. */
  private async rebalanceIfNeeded(tx: Queryable, status: TaskStatus, events: BoardEvent[]): Promise<Map<string, Task>> {
    const rows = await columnPositions(tx, status);
    const moved = new Map<string, Task>();
    if (!needsRebalance(rows.map((row) => row.position))) return moved;

    for (const [index, row] of rows.entries()) {
      const position = (index + 1) * POSITION_GAP;
      if (row.position === position) continue;
      const current = await getTask(tx, row.id);
      if (!current) continue;
      const task: Task = { ...current, position, updatedAt: nextUpdatedAt(current.updatedAt) };
      await updateTaskRow(tx, task);
      events.push({ type: 'task.updated', task, changed: ['position'], actor: SYSTEM_ACTOR });
      moved.set(task.id, task);
    }
    return moved;
  }
}
