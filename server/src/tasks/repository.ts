import type { TaskStatus } from '../../../shared/constants.js';
import type { BoardEvent, Task } from '../../../shared/types.js';
import type { Queryable } from '../db/client.js';

/** All task, event and meta SQL. Every function takes a Queryable so it can run inside a transaction. */

const TASK_COLUMNS = 'id, title, description, priority, assignee, status, position, updated_at';

interface TaskRow {
  id: string;
  title: string;
  description: string;
  priority: Task['priority'];
  assignee: string;
  status: TaskStatus;
  position: number | string;
  updated_at: Date | string;
}

export function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    assignee: row.assignee,
    status: row.status,
    position: Number(row.position),
    updatedAt: (row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at)).toISOString(),
  };
}

export async function listTasks(q: Queryable): Promise<Task[]> {
  const { rows } = await q.query<TaskRow>(`SELECT ${TASK_COLUMNS} FROM kanban.tasks ORDER BY status, position, id`);
  return rows.map(rowToTask);
}

export async function getTask(q: Queryable, id: string, opts: { forUpdate?: boolean } = {}): Promise<Task | null> {
  const { rows } = await q.query<TaskRow>(
    `SELECT ${TASK_COLUMNS} FROM kanban.tasks WHERE id = $1${opts.forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ? rowToTask(rows[0]) : null;
}

export async function insertTask(q: Queryable, task: Task): Promise<void> {
  await q.query(`INSERT INTO kanban.tasks (${TASK_COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
    task.id,
    task.title,
    task.description,
    task.priority,
    task.assignee,
    task.status,
    task.position,
    task.updatedAt,
  ]);
}

export async function updateTaskRow(q: Queryable, task: Task): Promise<void> {
  await q.query(
    `UPDATE kanban.tasks
        SET title = $2, description = $3, priority = $4, assignee = $5, status = $6, position = $7, updated_at = $8
      WHERE id = $1`,
    [task.id, task.title, task.description, task.priority, task.assignee, task.status, task.position, task.updatedAt],
  );
}

export async function deleteTaskRow(q: Queryable, id: string): Promise<boolean> {
  const { rows } = await q.query('DELETE FROM kanban.tasks WHERE id = $1 RETURNING id', [id]);
  return rows.length > 0;
}

export async function countTasks(q: Queryable): Promise<number> {
  const { rows } = await q.query<{ n: number | string }>('SELECT count(*) AS n FROM kanban.tasks');
  return Number(rows[0]?.n ?? 0);
}

export async function minPosition(q: Queryable, status: TaskStatus): Promise<number | undefined> {
  const { rows } = await q.query<{ min: number | string | null }>(
    'SELECT min(position) AS min FROM kanban.tasks WHERE status = $1',
    [status],
  );
  const min = rows[0]?.min;
  return min === null || min === undefined ? undefined : Number(min);
}

export async function columnPositions(
  q: Queryable,
  status: TaskStatus,
): Promise<Array<{ id: string; position: number }>> {
  const { rows } = await q.query<{ id: string; position: number | string }>(
    'SELECT id, position FROM kanban.tasks WHERE status = $1 ORDER BY position, id',
    [status],
  );
  return rows.map((row) => ({ id: row.id, position: Number(row.position) }));
}

function eventTaskId(event: BoardEvent): string {
  return event.type === 'task.deleted' ? event.taskId : event.task.id;
}

export async function appendEvent(q: Queryable, event: BoardEvent): Promise<number> {
  const { rows } = await q.query<{ id: number | string }>(
    'INSERT INTO kanban.events (type, task_id, payload) VALUES ($1, $2, $3) RETURNING id',
    [event.type, eventTaskId(event), JSON.stringify(event)],
  );
  return Number(rows[0]?.id);
}

export async function readEvents(
  q: Queryable,
  afterId: number,
  limit: number,
): Promise<Array<{ id: number; event: BoardEvent }>> {
  const { rows } = await q.query<{ id: number | string; payload: BoardEvent | string }>(
    'SELECT id, payload FROM kanban.events WHERE id > $1 ORDER BY id LIMIT $2',
    [afterId, limit],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    event: typeof row.payload === 'string' ? (JSON.parse(row.payload) as BoardEvent) : row.payload,
  }));
}

/** Lowest retained and highest event id (maxId is 0 when there are no events). */
export async function eventBounds(q: Queryable): Promise<{ minId: number | null; maxId: number }> {
  const { rows } = await q.query<{ min_id: number | string | null; max_id: number | string | null }>(
    'SELECT min(id) AS min_id, max(id) AS max_id FROM kanban.events',
  );
  const row = rows[0];
  return {
    minId: row?.min_id === null || row?.min_id === undefined ? null : Number(row.min_id),
    maxId: row?.max_id === null || row?.max_id === undefined ? 0 : Number(row.max_id),
  };
}

export async function getEpoch(q: Queryable): Promise<string> {
  const { rows } = await q.query<{ value: string }>("SELECT value FROM kanban.meta WHERE key = 'epoch'");
  const epoch = rows[0]?.value;
  if (!epoch) throw new Error('Database is not migrated: missing epoch');
  return epoch;
}

/** Deletes all but the newest `keep` events. Returns how many were deleted. */
export async function pruneEvents(q: Queryable, keep: number): Promise<number> {
  const { rows } = await q.query<{ n: number | string }>(
    `WITH removed AS (
       DELETE FROM kanban.events WHERE id <= (SELECT max(id) - $1 FROM kanban.events) RETURNING 1
     )
     SELECT count(*) AS n FROM removed`,
    [keep],
  );
  return Number(rows[0]?.n ?? 0);
}
