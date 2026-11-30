import { randomUUID } from 'node:crypto';
import { POSITION_GAP, type Priority, type TaskStatus } from '../../../shared/constants.js';
import type { Db } from './client.js';

/** Same lock the board service takes for writes, so seeding never interleaves with them. */
const WRITE_LOCK = 72310001;

interface SeedTask {
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: TaskStatus;
}

const SEED_TASKS: SeedTask[] = [
  {
    status: 'backlog',
    title: 'Offline downloads for episodes',
    description: 'Let viewers save episodes on Wi-Fi and watch them later without a connection.',
    priority: 'medium',
    assignee: '',
  },
  {
    status: 'backlog',
    title: 'Dark mode for the settings screen',
    description: 'Settings is the last screen that ignores the system theme.',
    priority: 'low',
    assignee: 'Kabir Rao',
  },
  {
    status: 'backlog',
    title: 'Research: personalised recommendation rail',
    description: 'Compare watch-history and similar-viewer signals for the home page rail.',
    priority: 'medium',
    assignee: '',
  },
  {
    status: 'backlog',
    title: 'Localise onboarding into Bengali and Hindi',
    description: 'Strings are extracted; translations and a language picker are still missing.',
    priority: 'medium',
    assignee: 'Meera Iyer',
  },
  {
    status: 'todo',
    title: 'Fix video buffering on slow 3G connections',
    description: 'Start at a lower bitrate and ramp up instead of stalling on the first segment.',
    priority: 'high',
    assignee: 'Diya Sen',
  },
  {
    status: 'todo',
    title: 'Subtitles drift out of sync after seeking',
    description: 'Reproducible on Android TV: seek back 30 s and subtitles lag by about 2 s.',
    priority: 'high',
    assignee: 'Aarav Shah',
  },
  {
    status: 'todo',
    title: "Design the 'Continue watching' row",
    description: 'Show progress bars and let people remove a title from the row.',
    priority: 'medium',
    assignee: 'Meera Iyer',
  },
  {
    status: 'in_progress',
    title: 'Migrate payments to the new gateway',
    description: 'Dual-write for a week, then switch reads. Keep the old webhook alive until renewals settle.',
    priority: 'high',
    assignee: 'Aarav Shah',
  },
  {
    status: 'in_progress',
    title: 'Typo-tolerant title search',
    description: 'Fuzzy matching so that "brokmesh" still finds "Byomkesh".',
    priority: 'medium',
    assignee: 'Kabir Rao',
  },
  {
    status: 'in_progress',
    title: 'Release notes for v2.4',
    description: '',
    priority: 'low',
    assignee: 'Diya Sen',
  },
  {
    status: 'done',
    title: 'CI pipeline with preview deploys',
    description: 'Every pull request gets a preview URL and runs the test suite.',
    priority: 'medium',
    assignee: 'Aarav Shah',
  },
  {
    status: 'done',
    title: 'Crash reporting in the Android app',
    description: 'Symbolicated stack traces now arrive within a minute of a crash.',
    priority: 'high',
    assignee: '',
  },
];

/** Inserts the demo tasks into a database that has never been seeded. Returns whether it seeded. */
export async function seedIfFresh(db: Db): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [WRITE_LOCK]);
    const { rows } = await tx.query("SELECT 1 FROM kanban.meta WHERE key = 'seeded'");
    if (rows.length > 0) return false;

    const nextPosition = new Map<TaskStatus, number>();
    const now = Date.now();
    for (const [index, task] of SEED_TASKS.entries()) {
      const position = (nextPosition.get(task.status) ?? 0) + POSITION_GAP;
      nextPosition.set(task.status, position);
      await tx.query(
        `INSERT INTO kanban.tasks (id, title, description, priority, assignee, status, position, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(),
          task.title,
          task.description,
          task.priority,
          task.assignee,
          task.status,
          position,
          new Date(now - (SEED_TASKS.length - index) * 37 * 60 * 1000).toISOString(),
        ],
      );
    }
    await tx.query("INSERT INTO kanban.meta (key, value) VALUES ('seeded', $1)", [new Date(now).toISOString()]);
    return true;
  });
}
