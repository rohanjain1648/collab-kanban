import { z } from 'zod';
import { LIMITS, PRIORITIES, TASK_STATUSES } from './constants.js';

const title = z
  .string()
  .trim()
  .min(1, 'Title is required')
  .max(LIMITS.title, `Title must be at most ${LIMITS.title} characters`);
const description = z.string().max(LIMITS.description, `Description must be at most ${LIMITS.description} characters`);
const priority = z.enum(PRIORITIES);
const assignee = z.string().trim().max(LIMITS.assignee, `Assignee must be at most ${LIMITS.assignee} characters`);
const status = z.enum(TASK_STATUSES);
const position = z.number();

/** Body of POST /api/tasks. The client may supply the id (a UUID) so retries are idempotent. */
export const createTaskSchema = z.strictObject({
  id: z.uuid().optional(),
  title,
  description: description.default(''),
  priority: priority.default('medium'),
  assignee: assignee.default(''),
  status: status.default('backlog'),
  position: position.optional(),
});

export type CreateTaskInput = z.input<typeof createTaskSchema>;
export type CreateTaskData = z.output<typeof createTaskSchema>;

/** Body of PATCH /api/tasks/:id: any non-empty subset of the editable fields. */
export const updateTaskSchema = z
  .strictObject({ title, description, priority, assignee, status, position })
  .partial()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: 'Provide at least one field to update',
  });

export type TaskPatch = z.output<typeof updateTaskSchema>;
