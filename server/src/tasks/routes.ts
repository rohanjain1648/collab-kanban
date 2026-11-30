import { Router } from 'express';
import { createTaskSchema, updateTaskSchema } from '../../../shared/schemas.js';
import { actorFromRequest } from '../http/client-info.js';
import { HttpError } from '../http/errors.js';
import type { BoardService } from './service.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every task id is a UUID, so anything else cannot exist: answer 404 without a query. */
function taskIdFrom(raw: string | undefined): string {
  if (!raw || !UUID_PATTERN.test(raw)) {
    throw new HttpError(404, 'TASK_NOT_FOUND', `Task ${raw ?? ''} does not exist.`);
  }
  return raw.toLowerCase();
}

export function taskRoutes(service: BoardService): Router {
  const router = Router();

  router.get('/board', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await service.getBoard());
  });

  router.post('/tasks', async (req, res) => {
    const input = createTaskSchema.parse(req.body ?? {});
    const { task, created } = await service.createTask(input, actorFromRequest(req));
    res.status(created ? 201 : 200).json(task);
  });

  router.patch('/tasks/:id', async (req, res) => {
    const id = taskIdFrom(req.params.id);
    const patch = updateTaskSchema.parse(req.body ?? {});
    res.json(await service.updateTask(id, patch, actorFromRequest(req)));
  });

  router.delete('/tasks/:id', async (req, res) => {
    await service.deleteTask(taskIdFrom(req.params.id), actorFromRequest(req));
    res.status(204).end();
  });

  return router;
}
