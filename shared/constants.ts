/** Column ids, in board order. A task's `status` is always one of these. */
export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const COLUMN_TITLES: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  done: 'Done',
};

/** The four board columns, in display order. */
export const COLUMNS: ReadonlyArray<{ id: TaskStatus; title: string }> = TASK_STATUSES.map((id) => ({
  id,
  title: COLUMN_TITLES[id],
}));

export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Editable task fields (everything except the server-owned id and updatedAt). */
export const TASK_FIELDS = ['title', 'description', 'priority', 'assignee', 'status', 'position'] as const;

export const LIMITS = {
  maxTasks: 500,
  title: 200,
  description: 5000,
  assignee: 60,
  clientName: 40,
} as const;

/** Distance between neighbouring positions when a task is placed at either end of a column. */
export const POSITION_GAP = 1024;

/** Neighbours closer than this trigger a renumbering of the column. */
export const REBALANCE_EPSILON = 1e-6;
