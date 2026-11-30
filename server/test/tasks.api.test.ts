import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { readEvents } from '../src/tasks/repository.js';
import { makeTestRuntime, UNKNOWN_ID, type TestRuntime } from './helpers.js';

let rt: TestRuntime;

beforeAll(async () => {
  rt = await makeTestRuntime();
});

afterAll(async () => {
  await rt.close();
});

beforeEach(async () => {
  await rt.reset();
});

async function createTask(body: Record<string, unknown> = { title: 'A task' }) {
  const res = await request(rt.app).post('/api/tasks').send(body).expect(201);
  return res.body as { id: string; title: string };
}

test('GET /api/board returns { columns, tasks, cursor } and is never cached', async () => {
  await createTask();
  const res = await request(rt.app).get('/api/board').expect(200);
  expect(res.body.columns.map((c: { id: string }) => c.id)).toEqual(['backlog', 'todo', 'in_progress', 'done']);
  expect(res.body.tasks).toHaveLength(1);
  expect(res.body.cursor).toBe(`${rt.epoch}.1`);
  expect(res.headers['cache-control']).toBe('no-store');
});

test('POST /api/tasks → 201 with the full Task; repeating with the same id → 200 with the same task', async () => {
  const id = '3f0c2a4e-8b1d-4c3e-9f6a-2b7d8e9f0a1b';
  const first = await request(rt.app).post('/api/tasks').send({ id, title: 'Write docs', status: 'todo' }).expect(201);
  expect(first.body).toEqual({
    id,
    title: 'Write docs',
    description: '',
    priority: 'medium',
    assignee: '',
    status: 'todo',
    position: 1024,
    updatedAt: expect.stringMatching(/Z$/),
  });
  const retry = await request(rt.app).post('/api/tasks').send({ id, title: 'Write docs', status: 'todo' }).expect(200);
  expect(retry.body).toEqual(first.body);
});

test('PATCH /api/tasks/:id → 200 with the merged task', async () => {
  const task = await createTask({ title: 'Original', description: 'keep' });
  const res = await request(rt.app)
    .patch(`/api/tasks/${task.id}`)
    .send({ status: 'done', position: 99.5 })
    .expect(200);
  expect(res.body).toMatchObject({ id: task.id, title: 'Original', description: 'keep', status: 'done', position: 99.5 });
});

test('DELETE /api/tasks/:id → 204, then 404 TASK_NOT_FOUND', async () => {
  const task = await createTask();
  await request(rt.app).delete(`/api/tasks/${task.id}`).expect(204);
  const again = await request(rt.app).delete(`/api/tasks/${task.id}`).expect(404);
  expect(again.body.error.code).toBe('TASK_NOT_FOUND');
});

test.each([
  ['invalid JSON', 'post', '/api/tasks', '{bad', 400, 'INVALID_JSON'],
  ['unknown field', 'post', '/api/tasks', { title: 'x', color: 'red' }, 400, 'VALIDATION_ERROR'],
  ['whitespace title', 'post', '/api/tasks', { title: '   ' }, 400, 'VALIDATION_ERROR'],
  ['missing body', 'post', '/api/tasks', undefined, 400, 'VALIDATION_ERROR'],
  ['string position', 'patch', '/api/tasks/<existing>', { position: 'top' }, 400, 'VALIDATION_ERROR'],
  ['empty patch', 'patch', '/api/tasks/<existing>', {}, 400, 'VALIDATION_ERROR'],
  ['unknown id', 'patch', `/api/tasks/${UNKNOWN_ID}`, { title: 'x' }, 404, 'TASK_NOT_FOUND'],
  ['non-uuid id', 'delete', '/api/tasks/not-a-uuid', undefined, 404, 'TASK_NOT_FOUND'],
  ['unknown route', 'get', '/api/nope', undefined, 404, 'NOT_FOUND'],
] as const)('%s → %i %s with an error body', async (_name, method, rawPath, body, status, code) => {
  let path: string = rawPath;
  if (path.includes('<existing>')) path = path.replace('<existing>', (await createTask()).id);
  let req = request(rt.app)[method](path);
  if (typeof body === 'string') req = req.set('Content-Type', 'application/json').send(body);
  else if (body !== undefined) req = req.send(body);
  const res = await req;
  expect(res.status).toBe(status);
  expect(res.body).toEqual({ error: expect.objectContaining({ code, message: expect.any(String) }) });
});

test('events carry the actor from X-Client-Id / X-Client-Name (URI-encoded)', async () => {
  await request(rt.app)
    .post('/api/tasks')
    .set('X-Client-Id', 'tab-1')
    .set('X-Client-Name', encodeURIComponent('Zoë Ånström'))
    .send({ title: 'Mine' })
    .expect(201);
  const [row] = await readEvents(rt.db, 0, 10);
  expect(row?.event.actor).toEqual({ clientId: 'tab-1', name: 'Zoë Ånström' });
});

test('an invalid client id header is dropped rather than stored', async () => {
  await request(rt.app).post('/api/tasks').set('X-Client-Id', 'bad id with spaces').send({ title: 'x' }).expect(201);
  const [row] = await readEvents(rt.db, 0, 10);
  expect(row?.event.actor.clientId).toBeNull();
});
