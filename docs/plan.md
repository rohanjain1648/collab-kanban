# Collaborative Kanban Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build, test and deploy the collaborative Kanban board in the design: a React + TypeScript frontend and an Express API on Postgres with a resumable SSE event stream, deployed on Vercel + Supabase.

**Architecture:** The repo is a single package with four parts:
- `shared/`: domain code used by both client and server.
- `server/`: the Express app. It runs standalone or as one Vercel Function.
- `web/`: the Vite + React single-page app.
- `api/`: the Vercel entry.

Each write saves the task row and an event row in one transaction. Writes are serialized by an advisory lock. `/api/events` streams the event log starting from a cursor. The client renders the confirmed server state with its pending optimistic ops applied on top.

**Tech Stack:** Node 22, TypeScript 5.9.3, Express 5, Zod 4, node-postgres + PGlite, React 19, Vite 8, Tailwind 4, @hello-pangea/dnd, Radix Dialog/Popover, sonner, lucide-react, Vitest 5 + supertest + Testing Library + jsdom, Playwright.

**Spec:** `docs/design.md`

## Global Constraints

- Columns, in order: Backlog `backlog`, Todo `todo`, In Progress `in_progress`, Done `done`.
- Task fields are exactly `id, title, description, priority ("low" | "medium" | "high"), assignee, status, position, updatedAt` (an ISO string).
- Endpoints are exactly `GET /api/board`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id`, `GET /api/events`.
- Error body: `{ "error": { "code": string, "message": string } }`.
- Limits:
  - At most 500 tasks.
  - Title 1–200 characters after trimming.
  - Description at most 5000 characters.
  - Assignee at most 60 characters after trimming.
- Positions:
  - The gap between neighbours is `1024`.
  - Renumber a column when two adjacent positions are closer than `1e-6`.
  - New tasks, and status changes made from the drawer, go to the top of the column.
- Simulated failures:
  - `FAILURE_RATE` defaults to `0.1`.
  - It applies to every request except `GET /api/events`, `/api/health` and `/api/cron/*`.
  - A failure returns `503 SIMULATED_FAILURE` before any work is done.
  - The `X-Chaos-Failure-Rate` and `X-Chaos-Latency-Ms` headers are honoured when `ALLOW_CHAOS_HEADERS` is not `false`.
- Identity headers: `X-Client-Id`, `X-Client-Name`.
- SSE:
  - The cursor is `"<epoch>.<eventId>"`.
  - Heartbeat every 15000 ms. Poll every 1000 ms.
  - `SSE_MAX_MS` is 240000 when the `VERCEL` env var is set and 0 (unlimited) otherwise.
  - Keep the last 5000 events.
- Database: Postgres schema `kanban`. Writes are serialized with `pg_advisory_xact_lock(72310001)`.
- URL state:
  - Params are `q`, `priority` (repeatable), `assignee` (repeatable; an empty value means Unassigned) and `task`.
  - Filter changes are written with `replaceState`, debounced by 250 ms. `task` is written with `pushState`.
- Tooling: TypeScript pinned to `5.9.3`. Node `22.x`. One root `package.json`. ESM. Relative imports in `server/` and `shared/` use `.js` extensions. `web/` imports shared code via the `@shared/*` alias.
- Vercel: region `bom1`. `api/index.ts` has `maxDuration` 300. Rewrite `/api/(.*)` to `/api`.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Search text with regex metacharacters or mixed case** (e.g. `C++ (beta)`) must match and highlight literally and never throw. → Task 10
2. **Unusual assignee names** (spaces, commas, apostrophes, non-ASCII, and Unassigned) must survive the URL round trip and filter correctly. → Task 10
3. **A `?task=<id>` deep link to a task that doesn't exist** shows a "no longer exists" drawer, and closing it removes the param. → Task 12
4. **Malformed requests** (invalid JSON, unknown fields, whitespace-only title, string position, unknown or non-UUID id) get a 4xx error body, never a 500. → Task 5
5. **Dropping into a column whose tasks are all filtered out, or that is empty,** places the task after the column's existing tasks without a position collision. → Task 11

---

## File map

```
package.json  tsconfig.base.json  vitest.config.ts  playwright.config.ts  vercel.json  Dockerfile  README.md
shared/   constants.ts types.ts schemas.ts position.ts cursor.ts index.ts (+ *.test.ts)
server/   tsconfig.json
  src/config.ts                 env → Config
  src/db/client.ts              Db interface; PGlite / node-postgres adapters
  src/db/migrate.ts seed.ts     schema + one-time seed
  src/tasks/repository.ts       all task/event/meta SQL
  src/tasks/service.ts          BoardService: transactions, events, positions
  src/realtime/hub.ts           EventHub: tails events for connected streams
  src/realtime/sse.ts           GET /api/events handler
  src/http/errors.ts chaos.ts client-info.ts
  src/tasks/routes.ts           REST routes
  src/app.ts runtime.ts index.ts
  test/helpers.ts *.test.ts
api/index.ts                    Vercel entry
web/      index.html vite.config.ts tsconfig.json
  src/main.tsx App.tsx index.css test/setup.ts
  src/lib/       api.ts identity.ts chaos.ts filters.ts highlight.ts format.ts
  src/store/     board-state.ts board-store.ts realtime.ts use-board.ts
  src/hooks/     use-url-state.ts
  src/components/ Board.tsx Column.tsx TaskCard.tsx board-dnd.ts TaskDrawer.tsx drawer-draft.ts
                  Header.tsx FilterBar.tsx AssigneeFilter.tsx SettingsMenu.tsx ConnectionBadge.tsx
                  PriorityBadge.tsx Avatar.tsx Highlight.tsx
e2e/board.spec.ts
```

---

### Task 1: Scaffold and shared domain module

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `server/tsconfig.json`, `web/tsconfig.json`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `shared/constants.ts`, `shared/types.ts`, `shared/schemas.ts`, `shared/position.ts`, `shared/cursor.ts`, `shared/index.ts`
- Test: `shared/schemas.test.ts`, `shared/position.test.ts`, `shared/cursor.test.ts`

**Interfaces — Produces:**
```ts
// constants.ts
export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const COLUMNS: ReadonlyArray<{ id: TaskStatus; title: string }>; // Backlog, Todo, In Progress, Done
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const LIMITS = { maxTasks: 500, title: 200, description: 5000, assignee: 60, clientName: 40 } as const;
export const POSITION_GAP = 1024;
export const REBALANCE_EPSILON = 1e-6;
// types.ts
export interface Task { id; title; description; priority: Priority; assignee; status: TaskStatus; position: number; updatedAt: string }
export type TaskField = Exclude<keyof Task, 'id' | 'updatedAt'>;
export interface Column { id: TaskStatus; title: string }
export interface BoardResponse { columns: Column[]; tasks: Task[]; cursor: string }
export interface Actor { clientId: string | null; name: string | null }
export type BoardEvent =
  | { type: 'task.created'; task: Task; actor: Actor }
  | { type: 'task.updated'; task: Task; changed: TaskField[]; actor: Actor }
  | { type: 'task.deleted'; taskId: string; actor: Actor };
export interface ApiErrorBody { error: { code: string; message: string; details?: unknown } }
// schemas.ts (zod 4, both .strict())
export const createTaskSchema; export type CreateTaskInput = z.input<…>; export type CreateTaskData = z.output<…>;
export const updateTaskSchema; export type TaskPatch = z.output<…>;
// position.ts
export function positionBetween(prev: number | undefined, next: number | undefined): number;
export function needsRebalance(sortedPositions: readonly number[]): boolean;
export function compareTasks(a: Pick<Task, 'position' | 'id'>, b: Pick<Task, 'position' | 'id'>): number;
// cursor.ts
export function formatCursor(epoch: string, eventId: number): string;
export function parseCursor(raw: string | null | undefined): { epoch: string; eventId: number } | null;
```

- [ ] **Step 1: Scaffold the repo.** Run `git init`. Write a `package.json` with `"type": "module"`, `"engines": { "node": "22.x" }` and these scripts:
  - `dev`: concurrently runs `dev:api` and `dev:web`
  - `dev:api`: `tsx watch server/src/index.ts`
  - `dev:web`: `vite --config web/vite.config.ts`
  - `build:web`: `vite build --config web/vite.config.ts`
  - `build`: `npm run typecheck && npm run build:web`
  - `start`: `tsx server/src/index.ts`
  - `typecheck`: `tsc -p server && tsc -p web`
  - `test`: `vitest run`
  - `test:e2e`: `playwright test`

  Then install dependencies:
  - Runtime: `express zod pg @electric-sql/pglite tsx react react-dom @hello-pangea/dnd @radix-ui/react-dialog @radix-ui/react-popover sonner lucide-react`
  - Dev: `typescript@5.9.3 vite @vitejs/plugin-react tailwindcss @tailwindcss/vite vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom supertest concurrently @playwright/test @types/express @types/pg @types/supertest @types/node @types/react @types/react-dom`

  Configure TypeScript in `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `skipLibCheck`, `noEmit`.
  - The server config uses `module`/`moduleResolution` `nodenext` and includes `src`, `test`, `../shared` and `../api`.
  - The web config uses `moduleResolution: bundler`, `jsx: react-jsx`, the `@shared/*` → `../shared/*` path alias, and includes `src`, `../shared` and `vite.config.ts`.

  In `vitest.config.ts`, define two `projects`:
  - `node`: environment `node`, includes `shared/**/*.test.ts` and `server/**/*.test.ts`.
  - `web`: extends `./web/vite.config.ts`, environment `jsdom`, `setupFiles: ['src/test/setup.ts']`.

  The `.gitignore` lists `node_modules dist .data .vercel .env* !.env.example test-results playwright-report`.
- [ ] **Step 2: Write the failing tests**
```ts
// shared/schemas.test.ts
test('createTaskSchema trims and applies defaults', () =>
  expect(createTaskSchema.parse({ title: '  Fix login  ' })).toEqual({ title: 'Fix login', description: '', priority: 'medium', assignee: '', status: 'backlog' }));
test.each([[{ title: '   ' }], [{ title: 'x', extra: 1 }], [{ title: 'x', priority: 'urgent' }], [{ title: 'x', status: 'Done' }], [{ title: 'x', position: '3' }], [{ title: 'x'.repeat(201) }]])
  ('createTaskSchema rejects %j', (input) => expect(createTaskSchema.safeParse(input).success).toBe(false));
test('updateTaskSchema accepts a partial patch', () => expect(updateTaskSchema.parse({ status: 'done', position: 1.5 })).toEqual({ status: 'done', position: 1.5 }));
test('updateTaskSchema rejects an empty patch', () => expect(updateTaskSchema.safeParse({}).success).toBe(false));
// shared/position.test.ts
expect(positionBetween(undefined, undefined)).toBe(1024); expect(positionBetween(undefined, 1024)).toBe(0);
expect(positionBetween(2048, undefined)).toBe(3072);       expect(positionBetween(1024, 2048)).toBe(1536);
expect(needsRebalance([1, 1 + 1e-7])).toBe(true); expect(needsRebalance([5, 5])).toBe(true); expect(needsRebalance([1, 2, 3])).toBe(false);
expect([{ id: 'b', position: 1 }, { id: 'a', position: 1 }, { id: 'c', position: 0 }].sort(compareTasks).map(t => t.id)).toEqual(['c', 'a', 'b']);
// shared/cursor.test.ts
expect(formatCursor('ab12', 7)).toBe('ab12.7'); expect(parseCursor('ab12.7')).toEqual({ epoch: 'ab12', eventId: 7 });
for (const bad of ['', null, undefined, 'junk', 'ab12.-1', 'ab12.x', '.5']) expect(parseCursor(bad)).toBeNull();
```
- [ ] **Step 3: Run them to make sure they fail.** Run `npx vitest run shared`. Expected: FAIL, because the modules can't be resolved.
- [ ] **Step 4: Implement the shared modules.** Write the code for each export in the Interfaces block. `positionBetween` returns the midpoint when both neighbours exist, and otherwise steps one `POSITION_GAP` away from the one that exists.
- [ ] **Step 5: Run the tests and make sure they pass.** Run `npx vitest run shared && npx tsc -p server`. Expected: all tests pass and no type errors.
- [ ] **Step 6: Commit.** Run `git add -A` and then `git commit -m "chore: scaffold repo and shared domain module"`.

### Task 2: Config and database layer

**Files:**
- Create: `server/src/config.ts`, `server/src/db/client.ts`, `server/src/db/migrate.ts`, `server/src/db/seed.ts`
- Test: `server/src/config.test.ts`, `server/src/db/db.test.ts`

**Interfaces:**
- Consumes: `TASK_STATUSES`, `PRIORITIES`, `POSITION_GAP` from Task 1.
- Produces:
```ts
export interface Config { port: number; databaseUrl: string | null; pgliteDir: string | null; failureRate: number;
  allowChaosHeaders: boolean; latencyMs: number; sseMaxMs: number; heartbeatMs: number; pollMs: number;
  eventRetention: number; cronSecret: string | null; serveStatic: string | null; seed: boolean }
export function loadConfig(env?: NodeJS.ProcessEnv): Config;
export interface Queryable { query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> }
export interface Db extends Queryable { readonly kind: 'pglite' | 'postgres';
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>; close(): Promise<void> }
export function createDb(opts: { databaseUrl: string | null; pgliteDir: string | null }): Promise<Db>; // pgliteDir null = in-memory
export function migrate(db: Db): Promise<void>;
export function seedIfFresh(db: Db): Promise<boolean>;
```

- [ ] **Step 1: Write the failing tests**
```ts
// config.test.ts
test('defaults', () => expect(loadConfig({})).toMatchObject({ port: 3001, databaseUrl: null, pgliteDir: '.data/pglite', failureRate: 0.1,
  allowChaosHeaders: true, latencyMs: 0, sseMaxMs: 0, heartbeatMs: 15000, pollMs: 1000, eventRetention: 5000, seed: true }));
test('vercel caps stream length', () => expect(loadConfig({ VERCEL: '1' }).sseMaxMs).toBe(240000));
test('PGLITE_DIR=memory means in-memory', () => expect(loadConfig({ PGLITE_DIR: 'memory' }).pgliteDir).toBeNull());
test('failure rate is clamped to [0,1]', () => { expect(loadConfig({ FAILURE_RATE: '2' }).failureRate).toBe(1); expect(loadConfig({ FAILURE_RATE: 'x' }).failureRate).toBe(0.1); });
// db.test.ts  (createDb({ databaseUrl: null, pgliteDir: null }))
test('migrate is idempotent and stores an epoch without dots', …);       // run twice; one meta row 'epoch' matching /^[a-z0-9-]+$/
test('seedIfFresh seeds 12 valid tasks once', …);                        // true, then false; still false after DELETE FROM kanban.tasks
test('transaction rolls back when the callback throws', …);              // insert inside tx, throw, count stays 0
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run server/src/config.test.ts server/src/db`. Expected: FAIL, because the modules are missing.
- [ ] **Step 3: Implement the config and the database layer.**
  - **Adapters:**
    - PGlite: `new PGlite(dir)`, or with no argument for an in-memory database. Its `transaction()` maps directly to ours.
    - node-postgres: a `Pool` with `max: 5` and `ssl: { rejectUnauthorized: false }` when the host isn't local. Run transactions as `BEGIN`/`COMMIT`/`ROLLBACK` on a checked-out client.
  - **migrate():** run in one transaction that first takes `pg_advisory_xact_lock(72310000)`. Then:
    - `CREATE SCHEMA IF NOT EXISTS kanban`.
    - Create the tables from design §6. Positions are `double precision`; `updated_at` is `timestamptz(3)`.
    - Create an index on `(status, position)`.
    - Insert the `meta` row `epoch` (a random UUID) `ON CONFLICT DO NOTHING`.
  - **seedIfFresh():** checks for the `meta` key `seeded`. If it's absent, insert 12 tasks (4 Backlog, 3 Todo, 3 In Progress, 2 Done) at positions 1024, 2048, … within each column, with a few unassigned, then set the key.
- [ ] **Step 4: Run the tests and make sure they pass.** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(server): config, Postgres/PGlite adapters, migrations and seed`.

### Task 3: Board service: transactional writes that record events

**Files:**
- Create: `server/src/tasks/repository.ts`, `server/src/tasks/service.ts`, `server/src/http/errors.ts` (only the `HttpError` class in this task)
- Test: `server/src/tasks/service.test.ts`

**Interfaces:**
- Consumes: `Db`, `Queryable`, `migrate` from Task 2, and the shared types and position helpers from Task 1.
- Produces:
```ts
export class HttpError extends Error { constructor(status: number, code: string, message: string, details?: unknown) }
// repository.ts — every function takes a Queryable so it can run inside a transaction
listTasks(q): Promise<Task[]>; getTask(q, id, opts?: { forUpdate?: boolean }): Promise<Task | null>;
insertTask(q, t: Task); updateTaskRow(q, t: Task); deleteTaskRow(q, id): Promise<boolean>; countTasks(q): Promise<number>;
columnPositions(q, status): Promise<Array<{ id: string; position: number }>>;   // ordered by position, id
appendEvent(q, e: BoardEvent): Promise<number>; readEvents(q, afterId: number, limit: number): Promise<Array<{ id: number; event: BoardEvent }>>;
eventBounds(q): Promise<{ minId: number | null; maxId: number }>; getEpoch(q): Promise<string>; pruneEvents(q, keep: number): Promise<number>;
// service.ts
export function nextUpdatedAt(previous: string | null, now?: number): string;    // ISO; strictly > previous
export class BoardService {
  constructor(db: Db, onCommitted?: () => void);
  getBoard(): Promise<BoardResponse>;                                            // cursor read BEFORE tasks
  createTask(input: CreateTaskData, actor: Actor): Promise<{ task: Task; created: boolean }>;
  updateTask(id: string, patch: TaskPatch, actor: Actor): Promise<Task>;         // 404 TASK_NOT_FOUND
  deleteTask(id: string, actor: Actor): Promise<void>;                           // 404 TASK_NOT_FOUND
}
```

- [ ] **Step 1: Write the failing tests.** Use a fresh in-memory PGlite for each test, with migrations run and no seed.
```ts
test('getBoard on a fresh db returns ordered columns, no tasks and cursor "<epoch>.0"', …);
test('createTask puts the task at the top of its column and records task.created with the actor', …); // position < existing min
test('createTask with an existing id returns it with created=false and records nothing', …);
test('createTask fails with 409 BOARD_FULL at 500 tasks', …);
test('updateTask changes only given fields, reports changed fields, bumps updatedAt', …);   // changed: ['priority']
test('updateTask with identical values records no event and keeps updatedAt', …);
test('updateTask with a new status and no position moves the task to the top of that column', …);
test('updateTask / deleteTask on an unknown id throw 404 TASK_NOT_FOUND', …);
test('deleteTask removes the row and records task.deleted', …);
test('nextUpdatedAt is strictly increasing within one millisecond', () =>
  expect(nextUpdatedAt('2026-01-01T00:00:00.500Z', Date.parse('2026-01-01T00:00:00.500Z'))).toBe('2026-01-01T00:00:00.501Z'));
test('renumbers a column when neighbours get closer than 1e-6, with one event per moved task', …);
test('onCommitted fires once per successful write and never for failed ones', …);
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run server/src/tasks`. Expected: FAIL.
- [ ] **Step 3: Implement the repository and BoardService.**
  - **Every write** runs in one transaction:
    1. Take `pg_advisory_xact_lock(72310001)`.
    2. Read the row `FOR UPDATE`.
    3. Validate and apply the change.
    4. Set `updatedAt` with `nextUpdatedAt`.
    5. Write the row.
    6. Call `appendEvent`.
    7. If the column now `needsRebalance`, renumber it to `(i + 1) * 1024`. Each task that moves gets a `task.updated` event with `changed: ['position']` and actor `{ clientId: null, name: null }`.

    `onCommitted` runs only after the commit.
  - **Default position:** the top of the column (`positionBetween(undefined, min)`).
  - **Row mapping:** convert `bigint` ids with `Number()` and `timestamptz` values with `toISOString()`.
- [ ] **Step 4: Run the tests and make sure they pass.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(server): board service with serialized writes, event log and fractional positions`.

### Task 4: EventHub, which tails the event log for connected streams

**Files:**
- Create: `server/src/realtime/hub.ts`
- Test: `server/src/realtime/hub.test.ts`

**Interfaces:**
- Consumes: `Db`; `readEvents` from Task 3.
- Produces:
```ts
export interface HubClient { readonly id: string; cursor: number; deliver(eventId: number, event: BoardEvent): void }
export class EventHub {
  constructor(opts: { db: Db; pollMs: number; batchSize?: number /* 200 */ });
  register(client: HubClient): () => void;   // returns unregister; triggers notify()
  notify(): void;                            // schedule an immediate tick (coalesced)
  tick(): Promise<void>;                     // single-flight; read events > min(cursor), deliver per client, advance cursors
  readonly size: number;
  stop(): void;
}
```

- [ ] **Step 1: Write the failing tests.** Use a `BoardService` whose `onCommitted` is `hub.notify`, with `pollMs: 50`.
```ts
test('delivers new events to a registered client in id order', …);
test('a client registered with an older cursor first receives the backlog, then live events, with no duplicates', …);
test('two clients with different cursors each get exactly what they lack', …);
test('poll picks up events written without notify (another instance)', …);   // appendEvent directly, wait 150 ms
test('polling stops when the last client unregisters', …);                  // spy on db.query: no calls after 150 ms
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run server/src/realtime/hub.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement EventHub.**
  - Start the poll timer when the first client registers and stop it when the last one leaves.
  - `tick` loops in batches while a full batch comes back.
  - If `tick` is called while one is already running, set a "run again" flag so a second pass follows.
- [ ] **Step 4: Run the tests and make sure they pass.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(server): event hub that tails the event log for open streams`.

### Task 5: REST API, the Express app, and the standalone server

**Files:**
- Modify: `server/src/http/errors.ts` (add `errorHandler`, `notFoundHandler`)
- Create: `server/src/http/chaos.ts`, `server/src/http/client-info.ts`, `server/src/tasks/routes.ts`, `server/src/app.ts`, `server/src/runtime.ts`, `server/src/index.ts`, `server/test/helpers.ts`
- Test: `server/test/tasks.api.test.ts`, `server/test/chaos.test.ts`

**Interfaces:**
- Consumes: `Config`, `createDb`, `migrate`, `seedIfFresh`, `BoardService`, `EventHub`.
- Produces:
```ts
export const errorHandler: ErrorRequestHandler;   // ZodError→400 VALIDATION_ERROR; body parse→400 INVALID_JSON; too large→413 PAYLOAD_TOO_LARGE; HttpError→its status; else 500 INTERNAL_ERROR
export const notFoundHandler: RequestHandler;     // 404 NOT_FOUND
export function chaosMiddleware(cfg: Pick<Config, 'failureRate' | 'allowChaosHeaders' | 'latencyMs'>, random?: () => number): RequestHandler;
export function actorFromRequest(req: Request): Actor;   // id: ≤64 chars of [A-Za-z0-9_-] else null; name: trimmed, ≤40 chars, else null
export function taskRoutes(service: BoardService): Router;
export interface AppDeps { config: Config; db: Db; hub: EventHub; service: BoardService; epoch: string }
export function createApp(deps: AppDeps): Express;      // json limit 32kb; /api/health (?deep=1 runs SELECT 1); chaos; routes; 404; errors; static+SPA fallback if config.serveStatic
export function getRuntime(config?: Config): Promise<AppDeps & { app: Express }>;   // memoized; cleared on init failure
export function makeTestRuntime(overrides?: Partial<Config>): Promise<AppDeps & { app: Express; close(): Promise<void> }>;   // server/test/helpers.ts: in-memory PGlite, failureRate 0, seed false
```

- [ ] **Step 1: Write the failing tests**
```ts
// tasks.api.test.ts
test('GET /api/board returns { columns, tasks, cursor }', …);
test('POST /api/tasks → 201 with the full Task; repeating with the same id → 200 with the same task', …);
test('PATCH /api/tasks/:id → 200 with merged task', …);
test('DELETE /api/tasks/:id → 204, then 404 TASK_NOT_FOUND', …);
test.each([
  ['invalid JSON', 'POST', '/api/tasks', '{bad', 400, 'INVALID_JSON'],
  ['unknown field', 'POST', '/api/tasks', { title: 'x', color: 'red' }, 400, 'VALIDATION_ERROR'],
  ['whitespace title', 'POST', '/api/tasks', { title: '   ' }, 400, 'VALIDATION_ERROR'],
  ['string position', 'PATCH', '/api/tasks/<existing>', { position: 'top' }, 400, 'VALIDATION_ERROR'],
  ['empty patch', 'PATCH', '/api/tasks/<existing>', {}, 400, 'VALIDATION_ERROR'],
  ['unknown id', 'PATCH', '/api/tasks/00000000-0000-4000-8000-000000000000', { title: 'x' }, 404, 'TASK_NOT_FOUND'],
  ['non-uuid id', 'DELETE', '/api/tasks/not-a-uuid', undefined, 404, 'TASK_NOT_FOUND'],
  ['unknown route', 'GET', '/api/nope', undefined, 404, 'NOT_FOUND'],
])('%s → %i %s with an error body', …);   // body matches { error: { code, message: expect.any(String) } }
test('events carry the actor from X-Client-Id / X-Client-Name', …);
// chaos.test.ts
test('failureRate 1 fails every mutation with 503 SIMULATED_FAILURE and changes nothing', …);
test('X-Chaos-Failure-Rate: 1 forces failure even when the server default is 0', …);
test('chaos headers are ignored when allowChaosHeaders is false', …);
test('GET /api/health is never failed', …);
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run server/test`. Expected: FAIL.
- [ ] **Step 3: Implement the middleware, the routes, `createApp`, `getRuntime`, and `index.ts`.**
  - `index.ts` loads the config, calls `getRuntime`, and listens on `config.port`. On SIGINT/SIGTERM it closes the database and the hub. It logs the URL.
  - Route parameter `:id` values that aren't UUIDs return 404 without querying the database.
- [ ] **Step 4: Run the tests and make sure they pass.** Then run `npm run dev:api` and check it by hand: `curl localhost:3001/api/board` returns the 12 seeded tasks.
- [ ] **Step 5: Commit.** Message: `feat(server): REST API with validation, error bodies and simulated failures`.

### Task 6: The SSE endpoint and the maintenance cron

**Files:**
- Create: `server/src/realtime/sse.ts`
- Modify: `server/src/app.ts` (mount `GET /api/events` and `GET /api/cron/maintenance`), `server/test/helpers.ts` (add `readSse(url, opts)`, which collects parsed SSE frames until a count or timeout)
- Test: `server/test/events.api.test.ts`

**Interfaces:**
- Consumes: `EventHub`, `eventBounds`, `pruneEvents`, `formatCursor`/`parseCursor`, `AppDeps`.
- Produces: `export function eventsHandler(deps: { db: Db; hub: EventHub; epoch: string; config: Pick<Config, 'sseMaxMs' | 'heartbeatMs'> }): RequestHandler`.
- **Wire format:**
  - `retry: 1500`
  - `event: ready` with `data: {"cursor":"<epoch>.<n>"}`
  - Each event as `id: <cursor>` plus `data: <BoardEvent JSON>`
  - `event: resync` with `data: {}`
  - `: ping`
- **Cursor precedence:** the `Last-Event-ID` header, then `?since=`. With neither, the stream is live-only from the current head.

- [ ] **Step 1: Write the failing tests.** These open a real `http.Server` on port 0 and read the stream with `fetch` plus a small SSE line parser in `server/test/helpers.ts`.
```ts
test('streams task.created after a POST, with id "<epoch>.<n>"', …);
test('?since=<cursor> replays events written before connecting, in order', …);
test('Last-Event-ID takes precedence over ?since', …);
test('a cursor from another epoch gets event: resync, then live events', …);
test('a cursor older than retained events (after pruneEvents) gets resync', …);
test('heartbeat comments arrive every heartbeatMs (set to 50 ms)', …);
test('the stream ends after sseMaxMs (set to 200 ms)', …);
test('GET /api/cron/maintenance requires Bearer CRON_SECRET when set and prunes to eventRetention', …);
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run server/test/events.api.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `eventsHandler`.**
  - Send the headers `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive` and `X-Accel-Buffering: no`, then call `flushHeaders()`.
  - Register the stream with the hub. Run the heartbeat and max-duration timers.
  - On `req.on('close')`, unregister from the hub and clear the timers.
  - Choose the starting cursor as in design §8.
- [ ] **Step 4: Run the tests and make sure they pass.** Then check by hand: `curl -N "localhost:3001/api/events?since=<cursor>"` prints each event as you PATCH from another shell.
- [ ] **Step 5: Commit.** Message: `feat(server): resumable SSE stream with replay, resync, heartbeat and cron pruning`.

### Task 7: Web scaffold, API client, identity and chaos settings

**Files:**
- Create: `web/index.html`, `web/vite.config.ts`, `web/src/main.tsx`, `web/src/App.tsx` (placeholder), `web/src/index.css`, `web/src/test/setup.ts`
- Create: `web/src/lib/api.ts`, `web/src/lib/identity.ts`, `web/src/lib/chaos.ts`
- Test: `web/src/lib/api.test.ts`, `web/src/lib/chaos.test.ts`

**Interfaces:**
- Consumes: the shared types and `CreateTaskInput`/`TaskPatch` from Task 1.
- Produces:
```ts
export class ApiError extends Error { readonly status: number; readonly code: string }   // status 0 = network/timeout
export interface CreateTaskRequest { id: string; title: string; description: string; priority: Priority; assignee: string; status: TaskStatus; position: number }
export interface ApiClient { getBoard(): Promise<BoardResponse>; createTask(r: CreateTaskRequest): Promise<Task>;
  updateTask(id: string, patch: TaskPatch): Promise<Task>; deleteTask(id: string): Promise<void> }
export function createApiClient(opts: { baseUrl?: string; fetch?: typeof fetch; headers?: () => Record<string, string>; timeoutMs?: number /* 15000 */ }): ApiClient;
export const clientId: string;                       // crypto.randomUUID() per page load
export function getDisplayName(): string; export function setDisplayName(name: string): void;   // localStorage 'kanban.displayName'; random "Adjective Animal" on first read
export interface ChaosSettings { failureRate: number | null; latencyMs: number }              // null = server default
export function getChaosSettings(): ChaosSettings; export function setChaosSettings(s: ChaosSettings): void;
export function subscribeChaos(fn: () => void): () => void;
export function requestHeaders(): Record<string, string>;   // X-Client-Id, X-Client-Name, plus chaos headers when set
```

- [ ] **Step 1: Set up Vite and the app shell.** In Vite: `root` = the `web` dir, plugins `react()` and `tailwindcss()`, the alias `@shared` → `../shared`, a dev server proxy from `/api` to `http://localhost:3001`, and `build.outDir: 'dist'`. `index.css` contains `@import "tailwindcss";` plus theme tokens. The test setup imports `@testing-library/jest-dom/vitest`.
- [ ] **Step 2: Write the failing tests**
```ts
test('sends JSON with request headers and returns the parsed task', …);          // mock fetch; asserts method, URL, X-Client-Id, body
test('maps an error body to ApiError(status, code, message)', …);                 // 503 SIMULATED_FAILURE
test('maps a non-JSON error to code HTTP_<status>', …);
test('maps a network failure / timeout to ApiError status 0 NETWORK_ERROR', …);  // fetch rejects; timeoutMs: 10 with a never-resolving fetch
test('deleteTask resolves on 204', …);
test('chaos settings persist in localStorage and requestHeaders includes X-Chaos-Failure-Rate only when set', …);
```
- [ ] **Step 3: Run them to make sure they fail.** Run `npx vitest run --project web src/lib`. Expected: FAIL.
- [ ] **Step 4: Implement the modules.**
- [ ] **Step 5: Run the tests, then `npm run build:web`.** Expected: PASS, and `web/dist/index.html` exists.
- [ ] **Step 6: Commit.** Message: `feat(web): scaffold, typed API client, identity and chaos settings`.

### Task 8: Board state and store: confirmed + pending

**Files:**
- Create: `web/src/store/board-state.ts`, `web/src/store/board-store.ts`, `web/src/store/use-board.ts`
- Test: `web/src/store/board-state.test.ts`, `web/src/store/board-store.test.ts`

**Interfaces:**
- Consumes: `ApiClient`, `ApiError`, `CreateTaskRequest` from Task 7; `positionBetween` and `compareTasks` from Task 1.
- Produces:
```ts
// board-state.ts (pure)
export type PendingOp = { opId: string; taskId: string } & (
  | { kind: 'create'; task: Task } | { kind: 'update'; patch: TaskPatch } | { kind: 'delete' });
export interface BoardData { confirmed: ReadonlyMap<string, Task>; tombstones: ReadonlySet<string>; pending: readonly PendingOp[] }
export function mergeServerTask(d: BoardData, t: Task): BoardData;          // newer updatedAt wins; tombstoned ids ignored
export function removeServerTask(d: BoardData, id: string): BoardData;      // delete + tombstone
export function deriveTasks(d: BoardData): Map<string, Task>;               // pending folded over confirmed
export function groupByStatus(tasks: Iterable<Task>): Record<TaskStatus, Task[]>;   // sorted with compareTasks
// board-store.ts
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';
export interface Notifier { error(message: string, retry?: () => void): void }
export interface RemoteChange { at: number; actorName: string | null; kind: 'created' | 'updated' | 'deleted'; fields: TaskField[] }
export interface BoardSnapshot { phase: 'loading' | 'ready' | 'error'; loadError: string | null; tasks: ReadonlyMap<string, Task>;
  columns: Record<TaskStatus, Task[]>; pendingTaskIds: ReadonlySet<string>; connection: ConnectionStatus; cursor: string | null;
  remoteChanges: ReadonlyMap<string, RemoteChange> }   // only changes by other clients; kept 4 s for flashes, latest per task for the drawer
export interface NewTaskInput { title: string; description?: string; priority?: Priority; assignee?: string; status: TaskStatus }
export class BoardStore {
  constructor(deps: { api: ApiClient; clientId: string; notify: Notifier; now?: () => number; retryDelaysMs?: number[] /* [500,1000,2000] */ });
  subscribe(fn: () => void): () => void; getSnapshot(): BoardSnapshot;
  load(): Promise<void>; resync(): Promise<void>;
  createTask(input: NewTaskInput): string;  updateTask(id: string, patch: TaskPatch): void;
  moveTask(id: string, status: TaskStatus, position: number): void;  deleteTask(id: string): void;
  applyEvent(event: BoardEvent, cursor: string): void;  setConnection(s: ConnectionStatus): void;
  beginDrag(): void;  endDrag(): void;
}
// use-board.ts
export const BoardStoreContext: React.Context<BoardStore | null>; export function useBoardStore(): BoardStore; export function useBoard(): BoardSnapshot;
```

- [ ] **Step 1: Write the failing pure-state tests**
```ts
test('mergeServerTask ignores an older or equal updatedAt and accepts a newer one', …);
test('mergeServerTask ignores tombstoned ids', …);
test('deriveTasks applies update patches on top of the confirmed task and skips ops for missing tasks', …);
test('deriveTasks prefers the confirmed copy when a create op is already confirmed', …);
test('groupByStatus returns all four columns sorted by position then id', …);
```
- [ ] **Step 2: Write the failing store tests.** Use a fake `ApiClient` whose calls return controllable deferred promises.
```ts
test('load retries a failed GET /api/board (simulated failure) and then becomes ready', …);
test('moveTask shows the move immediately and keeps it after success', …);
test('a failed move is rolled back and notify.error gets a retry callback that re-sends it', …);
test('rollback keeps a remote change that arrived while the request was in flight', …);   // remote rename of the SAME task + remote move of ANOTHER
test('an event never overrides a pending op: remote title + my pending status both show', …);
test('stale and duplicate events are ignored', …);
test('a task.deleted event tombstones the task; a late task.updated for it is ignored', …);
test('requests for the same task are sent one after another in order', …);
test('a failed create removes the task and cancels updates queued behind it', …);
test('update 404 removes the task and reports it was deleted by someone else; delete 404 counts as success', …);
test('events received between beginDrag and endDrag are applied only after endDrag', …);
test('remoteChanges records other clients only and expires after 4 s (fake timers)', …);
test('resync replaces confirmed tasks but keeps pending ops on top', …);
```
- [ ] **Step 3: Run them to make sure they fail.** Run `npx vitest run --project web src/store`. Expected: FAIL.
- [ ] **Step 4: Implement board-state, BoardStore and use-board.**
  - **Per-task request chain:** `Map<taskId, Promise>`. Each op checks a `cancelled` flag before it sends.
  - **Snapshots:** rebuild the snapshot object only on change, so `useSyncExternalStore` stays stable.
  - **Error copy:** `Couldn't move "<title>" — change undone.`, `Couldn't save "<title>"…`, `Couldn't create…`, `Couldn't delete…`. On a 404, use `"<title>" was deleted by someone else.` instead.
- [ ] **Step 5: Run the tests and make sure they pass.** Expected: PASS.
- [ ] **Step 6: Commit.** Message: `feat(web): board store with optimistic ops, rollback and event reconciliation`.

### Task 9: Realtime client

**Files:**
- Create: `web/src/store/realtime.ts`
- Test: `web/src/store/realtime.test.ts`

**Interfaces:**
- Consumes: `BoardStore` (`applyEvent`, `setConnection`, `resync`, `getSnapshot().cursor`), `clientId`.
- Produces:
```ts
export interface EventSourceLike { readyState: number; onopen: ((e: Event) => void) | null; onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: Event) => void) | null; addEventListener(type: string, fn: (e: MessageEvent) => void): void; close(): void }
export function connectRealtime(opts: { store: BoardStore; url?: string /* '/api/events' */; createEventSource?: (url: string) => EventSourceLike;
  backoffMs?: number[] /* [1000, 2000, 5000, 10000, 15000] */ }): { close(): void };
```

- [ ] **Step 1: Write the failing tests.** These use a fake EventSource class.
```ts
test('opens /api/events?since=<store cursor>&clientId=…', …);
test('onopen → live; message → store.applyEvent(parsed, e.lastEventId)', …);
test('error while CONNECTING → reconnecting (browser retries itself)', …);
test('error with CLOSED → reconnecting, then reopens with the latest cursor after backoff', …);
test('event "resync" calls store.resync()', …);
test('close() stops reconnect timers', …);
```
- [ ] **Step 2: Run them to make sure they fail, then implement, then run them to make sure they pass.** Run `npx vitest run --project web src/store/realtime.test.ts`.
- [ ] **Step 3: Commit.** Message: `feat(web): resilient SSE client with replay cursor and backoff`.

### Task 10: Filters, URL state and search highlighting

**Files:**
- Create: `web/src/lib/filters.ts`, `web/src/lib/highlight.ts`, `web/src/hooks/use-url-state.ts`
- Test: `web/src/lib/filters.test.ts`, `web/src/lib/highlight.test.ts`, `web/src/hooks/use-url-state.test.tsx`

**Interfaces — Produces:**
```ts
export interface Filters { q: string; priorities: Priority[]; assignees: string[] }   // '' in assignees = Unassigned
export const EMPTY_FILTERS: Filters;
export function parseFilters(search: string): Filters;                 // trims q; drops invalid priorities; dedupes
export function writeFilters(search: string, f: Filters): string;      // returns a new search string, preserving other params (e.g. task)
export function matchesFilters(t: Task, f: Filters): boolean;          // AND across types, OR within; q is a case-insensitive substring of title
export function isFiltering(f: Filters): boolean;
export function splitHighlight(text: string, query: string): Array<{ text: string; match: boolean }>;   // no RegExp
export function useFilters(): [Filters, (next: Filters) => void];      // state now; URL replaceState debounced 250 ms; follows popstate
export function useOpenTaskId(): [string | null, (id: string | null) => void];   // ?task= via pushState; Back closes
```

- [ ] **Step 1: Write the failing tests**
```ts
test('round-trips filters through the URL, keeping ?task', …);
test('assignee names with spaces, commas, apostrophes, non-ASCII and Unassigned survive the round trip', () => {
  const f = { q: '', priorities: [], assignees: ["O'Brien, Jr.", 'Zoë Ånström', ''] };
  expect(parseFilters(writeFilters('?task=1', f))).toEqual(f); });
test('ignores unknown priorities and trims q', () => expect(parseFilters('?q=%20login%20&priority=urgent&priority=high')).toMatchObject({ q: 'login', priorities: ['high'] }));
test('search, priority and assignee filters combine (AND across, OR within)', …);
test('matches search text literally, case-insensitive, including regex characters', () =>
  expect(matchesFilters(task({ title: 'Fix C++ (beta) build' }), { ...EMPTY_FILTERS, q: 'c++ (' })).toBe(true));
test('splitHighlight marks every case-insensitive match and never throws on metacharacters', () =>
  expect(splitHighlight('a+b A+B', 'a+b')).toEqual([{ text: 'a+b', match: true }, { text: ' ', match: false }, { text: 'A+B', match: true }]));
test('useFilters writes the URL once after 250 ms of typing (fake timers) and restores on popstate', …);
test('useOpenTaskId pushes ?task= and a popstate back clears it', …);
```
- [ ] **Step 2: Run them to make sure they fail, then implement, then run them to make sure they pass.** Run `npx vitest run --project web src/lib src/hooks`.
- [ ] **Step 3: Commit.** Message: `feat(web): URL-synced search and filters with literal highlighting`.

### Task 11: Board UI with drag and drop

**Files:**
- Create: `web/src/components/board-dnd.ts`, `Board.tsx`, `Column.tsx`, `TaskCard.tsx`, `PriorityBadge.tsx`, `Avatar.tsx`, `Highlight.tsx`, `web/src/lib/format.ts`
- Test: `web/src/components/board-dnd.test.ts`, `web/src/components/Board.test.tsx`

**Interfaces:**
- Consumes: `useBoard`, `useBoardStore`, `Filters`/`matchesFilters`/`isFiltering`, `splitHighlight`, `positionBetween`.
- Produces:
```ts
export function computeDropPosition(a: { columnTasks: Task[] /* full column, sorted, may include dragged */; visibleIds: string[];
  draggedId: string; destinationIndex: number }): number;
export function Board(props: { filters: Filters; onOpenTask(id: string): void; onCreateInColumn(status: TaskStatus): void }): JSX.Element;
export function initials(name: string): string; export function colorFor(name: string): string; export function timeAgo(iso: string, now?: number): string;
```

- [ ] **Step 1: Write the failing tests**
```ts
test('drop between two visible neighbours takes their midpoint', …);
test('drop at the top / bottom of the visible list steps one gap past the neighbour', …);
test('reordering within the same column ignores the dragged task when finding neighbours', …);
test('drop into a column whose tasks are all filtered out lands after the last task without colliding', () =>
  expect(computeDropPosition({ columnTasks: [t(1024), t(2048)], visibleIds: [], draggedId: 'x', destinationIndex: 0 })).toBe(3072));
test('drop into an empty column gets 1024', …);
test('Board renders four columns in order with counts "shown / total" when filtering', …);   // render with a seeded BoardStore + fake api
test('a card shows a pending indicator while its op is in flight', …);
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run --project web src/components`.
- [ ] **Step 3: Implement the board.**
  - **Drag and drop:** `DragDropContext` calls `store.beginDrag()` on `onDragStart`. On `onDragEnd` it computes the position, calls `moveTask`, then calls `store.endDrag()`, all in the same tick.
  - **Columns:** each column is a `Droppable`. The body grows with its content (no inner scroll container), and the board scrolls horizontally on narrow screens.
  - **Cards:** each card is a `Draggable`. Clicking it calls `onOpenTask`. A card flashes when `remoteChanges` has an entry for it that is less than 4 s old.
  - **Empty states:** "No tasks" when a column is empty, and "No matching tasks" when everything in it is filtered out.
- [ ] **Step 4: Run the tests and make sure they pass. Check by hand with `npm run dev`:**
  - Drag a card within a column and across columns, with the mouse and with the keyboard (Space, then the arrow keys, then Space).
  - With ⚙ set to 100% (once Task 13 exists; until then use DevTools to add the header), a drop snaps back and shows a toast.
- [ ] **Step 5: Commit.** Message: `feat(web): Kanban board with drag and drop, fractional drop positions and live flashes`.

### Task 12: Task drawer: view, edit, create and delete, with conflict handling

**Files:**
- Create: `web/src/components/drawer-draft.ts`, `web/src/components/TaskDrawer.tsx`
- Test: `web/src/components/drawer-draft.test.ts`, `web/src/components/TaskDrawer.test.tsx`

**Interfaces:**
- Consumes: `useBoard`, `useBoardStore`, `RemoteChange`, `COLUMNS`, `PRIORITIES`, `createTaskSchema`.
- Produces:
```ts
export type DraftField = 'title' | 'description' | 'assignee';
export interface FieldDraft { value: string; base: string }   // base = server value when editing started
export function isDirty(d: FieldDraft | undefined): boolean;
export function hasConflict(d: FieldDraft | undefined, current: string): boolean;   // dirty && current !== d.base
export type DrawerState = { mode: 'view'; taskId: string } | { mode: 'create'; status: TaskStatus } | null;
export function TaskDrawer(props: { state: DrawerState; onClose(): void; assigneeSuggestions: string[] }): JSX.Element;
```

- [ ] **Step 1: Write the failing tests**
```ts
test('isDirty / hasConflict truth table', …);
test('changing priority or status calls updateTask immediately; status goes to the top of the new column', …);
test('editing the description saves on blur with only that field in the patch', …);
test('a remote change to a field I am editing keeps my text and shows "Changed by <name>"; "Use theirs" adopts it', …);
test('a remote change to an untouched field updates the drawer live', …);
test('a task deleted by someone else shows the deleted notice instead of closing', …);
test('a ?task id that does not exist shows "This task no longer exists" and Close calls onClose', …);
test('create mode requires a non-blank title, creates once, and closes', …);   // double Enter does not create twice
test('delete asks for confirmation, then deletes and closes', …);
```
- [ ] **Step 2: Run them to make sure they fail.** Run `npx vitest run --project web src/components/drawer-draft.test.ts src/components/TaskDrawer.test.tsx`.
- [ ] **Step 3: Implement the drawer.** It is a Radix Dialog styled as a right-hand drawer. It holds title, status `<select>`, priority segmented buttons, assignee input with a `<datalist>`, description textarea, "Updated <timeAgo>", and Delete with an inline confirm.
- [ ] **Step 4: Run the tests and make sure they pass.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(web): task drawer with inline saves, conflict hints and remote-delete handling`.

### Task 13: App shell: header, filter bar, settings, connection badge, toasts, shortcuts

**Files:**
- Create: `web/src/components/Header.tsx`, `FilterBar.tsx`, `AssigneeFilter.tsx`, `SettingsMenu.tsx`, `ConnectionBadge.tsx`
- Modify: `web/src/App.tsx`, `web/src/main.tsx`
- Test: `web/src/App.test.tsx`

**Interfaces:**
- Consumes: everything in Tasks 7–12.
- Wiring:
  - `main.tsx` creates `createApiClient({ headers: requestHeaders })`, a `BoardStore` with a sonner-backed `Notifier`, and the `BoardStoreContext` provider. It then calls `store.load()` and, once that resolves, `connectRealtime({ store })`.
  - `App` uses `useFilters` and `useOpenTaskId` and renders Header, FilterBar, Board, TaskDrawer and the `<Toaster />`.
  - Keyboard shortcuts: `/` focuses search and `n` opens create, both ignored while typing in a field. Esc closes the drawer, which Radix already handles.

- [ ] **Step 1: Write the failing tests**
```ts
test('typing in search narrows cards, highlights the match, and writes ?q= after 250 ms', …);
test('priority chips and assignee filter combine with search; Clear resets the URL', …);
test('loading shows a skeleton; a failed load after retries shows an error with a Retry button', …);
test('clicking a card opens the drawer and adds ?task=', …);
test('the settings menu changes the display name and the simulated failure rate', …);
```
- [ ] **Step 2: Run them to make sure they fail, then implement, then run them to make sure they pass.** Run `npx vitest run --project web src/App.test.tsx`.
- [ ] **Step 3: Check the whole UI by hand with `npm run dev` in two browser windows.** Commit with the message `feat(web): app shell with filters, settings, connection status and shortcuts`.

### Task 14: End-to-end tests

**Files:**
- Create: `playwright.config.ts`, `e2e/board.spec.ts`

**Interfaces:**
- Consumes: the standalone server, run as `npm run build:web && npm start` with `PORT=4173 PGLITE_DIR=memory FAILURE_RATE=0 SERVE_STATIC=web/dist`.
- Produces: `npm run test:e2e`.

- [ ] **Step 1: Write the tests.** Each one opens two browser contexts, A and B.
```ts
test('a task created, moved and deleted in A shows up in B without reload', …);   // move via keyboard DnD
test('a move that fails on the server rolls back and shows an error', …);         // ⚙ failure rate 100% in A
test('search and filters are restored from the URL after reload', …);
test('my unsaved description survives a remote edit and shows the conflict hint', …);
```
- [ ] **Step 2: Run them.** Install the browser with `npx playwright install chromium`, then run `npm run test:e2e`. Expected: 4 passed. Fix any app bugs they reveal and add a unit test for each.
- [ ] **Step 3: Commit.** Message: `test(e2e): two-user collaboration, rollback, URL state and conflict flows`.

### Task 15: Vercel entry, deploy configuration, Dockerfile and README

**Files:**
- Create: `api/index.ts`, `vercel.json`, `Dockerfile`, `.dockerignore`, `README.md`

**Interfaces:**
- Consumes: `getRuntime`.
- `api/index.ts`: `export default async function handler(req, res) { const { app } = await getRuntime(); app(req, res); }`. When it runs on Vercel, it attaches the pg pool with `@vercel/functions`' `attachDatabasePool`, if that package exports it.
- `vercel.json`:
  - `buildCommand`: `npm run build`
  - `outputDirectory`: `web/dist`
  - `regions`: `["bom1"]`
  - `functions`: `{ "api/index.ts": { "maxDuration": 300 } }`
  - `rewrites`: `[{ "source": "/api/(.*)", "destination": "/api" }]`
  - `crons`: `[{ "path": "/api/cron/maintenance", "schedule": "0 3 * * *" }]`
- README sections:
  - Overview and live link
  - Quick start (`npm install`, `npm run dev`, tests)
  - Architecture
  - API reference
  - What's complete and what's not
  - Optimistic updates and rollback
  - Real-time without overwriting local changes
  - Simulated failures and how to trigger them
  - Deployment
  - Coding agents used: Claude Code with Claude Opus 5.5

- [ ] **Step 1: Write the files.** In the Dockerfile, run `npm ci`, then `npm run build:web`, then `npm start` with `SERVE_STATIC=web/dist`.
- [ ] **Step 2: Verify.** Run `npm run build` and `npm test`, then `npm run test:e2e`. Then build the Docker image: `docker build -t collab-kanban . && docker run -p 3001:3001 collab-kanban`, and check that `curl localhost:3001/api/board` responds. Expected: everything passes.
- [ ] **Step 3: Commit.** Message: `docs: README; build: Vercel entry, vercel.json and Dockerfile`.

### Task 16: Provision, push, deploy and smoke-test

**Files:**
- Modify: `README.md` (add the live link and the repo link)

- [ ] **Step 1: Set up Supabase.**
  - Create the project `collab-kanban` in `ap-south-1` and wait for `ACTIVE_HEALTHY`.
  - Compute a SCRAM-SHA-256 verifier for a random 32-byte password locally.
  - Run `CREATE ROLE kanban_app LOGIN PASSWORD '<verifier>'` and `GRANT CREATE ON DATABASE postgres TO kanban_app`.
  - Find the pooler host by trying `aws-0`/`aws-1-ap-south-1.pooler.supabase.com:6543` with user `kanban_app.<ref>`.
  - Run `migrate` and `seedIfFresh` against it from local.
- [ ] **Step 2: Push to GitHub.** Run `gh repo create rohanjain1648/collab-kanban --public --source . --push`.
- [ ] **Step 3: Set up and deploy on Vercel.**
  - Run `vercel link` and connect the Git repo.
  - Add `DATABASE_URL`, `CRON_SECRET` and `FAILURE_RATE=0.1` with `vercel env add`, piping the values in on stdin so they never appear in output.
  - Run `vercel deploy --prod`.
  - Verify with `vercel inspect <url> --json`: the region is `bom1` and the function timeout is 300.
- [ ] **Step 4: Smoke-test the live site.** Run the Playwright suite against the production URL (`BASE_URL=<url> npx playwright test --grep-invert conflict`). Watch `curl -N <url>/api/events` while you PATCH from another shell, and confirm each event arrives within about 1 s rather than when the stream closes. If events are buffered, switch the events route to the Web-Response fallback from the design.
- [ ] **Step 5: Finish up.** Reset the board to the seed, update the README links, then commit and push. Message: `docs: add live demo and repository links`.

### Task 17 (optional, after everything above passes): Who's online

**Files:**
- Modify: `server/src/db/migrate.ts` (a `kanban.presence` table), `server/src/realtime/sse.ts`, `server/src/realtime/hub.ts`, `web/src/store/*`, `web/src/components/Header.tsx`
- Test: `server/test/events.api.test.ts` (presence events), `web/src/store/board-store.test.ts`

- [ ] **Step 1: Server side.** The SSE stream upserts `(client_id, name, last_seen)` on connect and on each heartbeat, and deletes it on close. Online means seen within the last 45 s. The hub sends `event: presence` with `[{ clientId, name }]` whenever the set changes, checking at most every 5 s.
- [ ] **Step 2: Client side.** The header shows up to 5 avatars and a "+N" count. Test this first, implement, check that the tests pass, and commit with the message `feat: presence avatars`.
