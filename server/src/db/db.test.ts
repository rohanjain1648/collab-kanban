import { afterEach, beforeEach, expect, test } from 'vitest';
import { PRIORITIES, TASK_STATUSES } from '../../../shared/constants.js';
import { createDb, type Db } from './client.js';
import { migrate } from './migrate.js';
import { seedIfFresh } from './seed.js';

let db: Db;

beforeEach(async () => {
  db = await createDb({ databaseUrl: null, pgliteDir: null });
});

afterEach(async () => {
  await db.close();
});

test('migrate is idempotent and stores one epoch without dots', async () => {
  await migrate(db);
  await migrate(db);
  const { rows } = await db.query<{ value: string }>("SELECT value FROM kanban.meta WHERE key = 'epoch'");
  expect(rows).toHaveLength(1);
  expect(rows[0]?.value).toMatch(/^[a-z0-9-]+$/);
});

test('seedIfFresh seeds 12 valid tasks exactly once', async () => {
  await migrate(db);
  expect(await seedIfFresh(db)).toBe(true);

  const { rows } = await db.query<{ status: string; priority: string; position: number }>(
    'SELECT status, priority, position FROM kanban.tasks',
  );
  expect(rows).toHaveLength(12);
  for (const row of rows) {
    expect(TASK_STATUSES).toContain(row.status);
    expect(PRIORITIES).toContain(row.priority);
    expect(typeof row.position).toBe('number');
  }

  expect(await seedIfFresh(db)).toBe(false);
  await db.query('DELETE FROM kanban.tasks');
  expect(await seedIfFresh(db)).toBe(false);
});

test('transaction rolls back when the callback throws', async () => {
  await migrate(db);
  await expect(
    db.transaction(async (tx) => {
      await tx.query("INSERT INTO kanban.meta (key, value) VALUES ('probe', 'x')");
      throw new Error('boom');
    }),
  ).rejects.toThrow('boom');
  const { rows } = await db.query("SELECT 1 FROM kanban.meta WHERE key = 'probe'");
  expect(rows).toHaveLength(0);
});

test('transaction returns the callback result after commit', async () => {
  await migrate(db);
  const result = await db.transaction(async (tx) => {
    await tx.query("INSERT INTO kanban.meta (key, value) VALUES ('probe', 'y')");
    return 42;
  });
  expect(result).toBe(42);
  const { rows } = await db.query<{ value: string }>("SELECT value FROM kanban.meta WHERE key = 'probe'");
  expect(rows[0]?.value).toBe('y');
});
