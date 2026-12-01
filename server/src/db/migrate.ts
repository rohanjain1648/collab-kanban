import { randomUUID } from 'node:crypto';
import type { Db } from './client.js';

/** Serializes concurrent migrations (several serverless instances may cold-start at once). */
const MIGRATION_LOCK = 72310000;

const STATEMENTS = [
  'CREATE SCHEMA IF NOT EXISTS kanban',
  `CREATE TABLE IF NOT EXISTS kanban.tasks (
     id          text PRIMARY KEY,
     title       text NOT NULL,
     description text NOT NULL DEFAULT '',
     priority    text NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
     assignee    text NOT NULL DEFAULT '',
     status      text NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'done')),
     position    double precision NOT NULL,
     updated_at  timestamptz(3) NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS tasks_status_position_idx ON kanban.tasks (status, position)',
  `CREATE TABLE IF NOT EXISTS kanban.events (
     id         bigserial PRIMARY KEY,
     type       text NOT NULL,
     task_id    text NOT NULL,
     payload    jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS kanban.meta (
     key   text PRIMARY KEY,
     value text NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS kanban.presence (
     client_id text PRIMARY KEY,
     name      text NOT NULL,
     last_seen timestamptz NOT NULL DEFAULT now()
   )`,
];

export async function migrate(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    for (const statement of STATEMENTS) await tx.query(statement);
    await tx.query("INSERT INTO kanban.meta (key, value) VALUES ('epoch', $1) ON CONFLICT (key) DO NOTHING", [
      randomUUID(),
    ]);
  });
}
