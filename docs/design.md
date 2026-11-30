# Collaborative Kanban Board: Design

Date: 2026-11-30 · Status: approved 2026-11-30

## 1. Intent

This is a submission for a one-day machine coding round. It is a Kanban board with four columns (Backlog, Todo,
In Progress, Done) that several people can edit at the same time. The frontend is React + TypeScript and the
backend is a Node.js API with a database. It is deployed publicly and comes with a README.

Reviewers will check the seven listed requirements. The brief singles out two hard parts, and they set the bar for this build:

1. **Rollback.** When a change is shown immediately but the server then rejects it, undo it and show an error.
2. **Live events vs. local work.** Apply other people's changes without overwriting what this user is
   doing right now.

## 2. Goals, non-goals, anti-goals

**Goals**
- All seven requirements: board CRUD, drag and drop, search and filters, a task drawer, optimistic updates with
  rollback, real-time collaboration, and filters kept in the URL.
- The exact API surface: `GET /api/board`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id`,
  `GET /api/events`.
- The API fails at random, on purpose, so that error handling can be tested.
- Runs locally with `npm install && npm run dev` and no other setup.
- Deployed on Vercel. The README covers the five points the brief asks for.
- Automated tests for the concurrency logic, the API, and the main user flows.

**Non-goals:** auth/accounts, multiple boards, custom columns, comments/attachments, undo history, offline mode.

**Anti-goals** (count as failures even if everything else works)
- A failed request that "rolls back" by restoring an old snapshot, and so wipes out changes other people made
  while the request was in flight.
- A live event that moves a card out from under the user's pointer mid-drag, or replaces text they are typing.
- Events lost for good after a reconnect, so the board drifts from the server until someone reloads.
- A reviewer who can't run the project locally with one command.

## 3. Constraints

- Stack set by the brief: React + TypeScript frontend, Node.js backend, any database.
- **Hosting (chosen by the user):** Vercel Hobby with a hosted Postgres, a new free Supabase project in
  `ap-south-1`. Functions are pinned to `bom1` (Mumbai) so they sit next to the database. A Vercel function is
  cut off after a few minutes, and requests can land on different instances. So live updates can't rely on
  server memory alone.
- The task shape is the brief's. `status` takes one of the column ids `backlog | todo | in_progress | done`.
- TypeScript is pinned to **5.9.3**, the version Vercel's Node builder bundles for compiling `api/*.ts`. The
  other packages use their current majors (Vite 8, Vitest 5, React 19, Express 5, Tailwind 4, Zod 4).

## 4. Approaches considered

| Approach | How live updates work | Trade-off |
|---|---|---|
| **A. Database event log + resumable SSE (chosen)** | Every write stores the task and an event row in one transaction. `GET /api/events` streams that log from a cursor. | More code (event table, tailer). In return, nothing is lost on reconnects or function cut-offs, and it runs on serverless and normal servers alike. |
| B. In-memory broadcast + SQLite | The server keeps a list of open streams and pushes to them. | Least code and instant. But it needs one always-on server, which rules out Vercel, and after a disconnect the client must reload the whole board. |
| C. Third-party realtime (Supabase Realtime, Pusher) | The browser subscribes to the vendor directly. | Rejected: the brief wants *our backend* to stream `GET /api/events`. |

The user chose Vercel + Postgres, which needs A.

## 5. Architecture

```
Browser ──REST (JSON)──▶ Express app ── one Vercel Function at /api/* ──▶ Postgres (schema "kanban")
   ▲                          │  writes: task row + event row in one transaction        tasks / events / meta
   └──── SSE /api/events ◀────┘  hub tails the events table (wake on local write + 1 s poll)
```

Repository (one `package.json`, no workspace symlinks, so Vercel's function bundler sees only plain relative
imports):

```
shared/   isomorphic TS: Task types, zod schemas, column constants, position math, event types
server/   Express app (createApp), db adapters, routes, realtime hub, chaos middleware, standalone entry
web/      Vite + React app
api/      index.ts: Vercel entry that exports the Express app
e2e/      Playwright tests
docs/     this design + the implementation plan
```

The database adapter uses node-postgres when `DATABASE_URL` is set. Otherwise it uses **PGlite**, Postgres
compiled to WASM and embedded in the server. Both run the same SQL, so local dev needs no database install.
Tests use PGlite in memory.

## 6. Data model

```sql
kanban.tasks  (id text pk, title text, description text, priority text check(low|medium|high),
               assignee text, status text check(backlog|todo|in_progress|done),
               position double precision, updated_at timestamptz(3))   index (status, position)
kanban.events (id bigserial pk, type text, task_id text, payload jsonb, created_at timestamptz)
kanban.meta   (key text pk, value text)  -- 'epoch' (random id per database), 'seeded'
```

The tables live in their own `kanban` schema, so Supabase's public REST API doesn't expose them. Migrations are
idempotent. They run once per server instance at startup, under an advisory lock. A fresh database gets about
12 demo tasks, seeded once and never re-seeded.

## 7. API

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/api/board` | none | `200 { columns, tasks, cursor }` | 503 simulated |
| POST | `/api/tasks` | `{ id?, title, description?, priority?, assignee?, status?, position? }` | `201 Task` (`200` if that id already exists, so retries are safe) | 400, 409 board full, 503 |
| PATCH | `/api/tasks/:id` | any subset of `title, description, priority, assignee, status, position` | `200 Task` | 400, 404, 503 |
| DELETE | `/api/tasks/:id` | none | `204` | 404, 503 |
| GET | `/api/events` | `?since=<cursor>` or a `Last-Event-ID` header | `text/event-stream` | none |

- Errors are returned as `{ "error": { "code", "message" } }`. Request bodies are validated with the same zod
  schemas the client uses.
- **Writes:** `BEGIN` → `pg_advisory_xact_lock` → read the row → apply the change →
  `updatedAt = max(now, previous + 1 ms)` → write the row → insert the event → `COMMIT` → wake the local hub.
  - The lock makes writes run one at a time, so event ids commit in order and a reader following the event log
    never skips a gap.
  - `updatedAt` always increases for a given task, so it doubles as the task's version.
- **PATCH is partial.** Two people editing different fields both keep their changes. When they edit the same
  field, the later write wins, in the order the server applied them.
- **Positions are fractional.** On a drop, the client sends the midpoint between the visible neighbours. A move
  therefore updates a single row, and filtered views still drop in the right place. If two neighbours end up
  closer than 1e-6, the server renumbers the column and emits events for it.
  - New tasks, and status changes made from the drawer, go to the top of the column.
- **Simulated failures:** middleware fails `FAILURE_RATE` (default `0.1`) of non-SSE requests with `503`, before
  any work is done, and can add latency. For demos, the request headers `X-Chaos-Failure-Rate` and
  `X-Chaos-Latency-Ms` override this per request when `ALLOW_CHAOS_HEADERS=true`.
- Requests carry `X-Client-Id` (one per browser tab) and `X-Client-Name`. Every event records who made the
  change (its actor).

Events:

```ts
type BoardEvent =
  | { type: 'task.created'; task: Task; actor: Actor }
  | { type: 'task.updated'; task: Task; changed: TaskField[]; actor: Actor }
  | { type: 'task.deleted'; taskId: string; actor: Actor };
type Actor = { clientId: string | null; name: string | null };
```

## 8. Real-time delivery

- **Cursor:** `"<epoch>.<eventId>"`. `GET /api/board` reads the cursor *before* it reads the task snapshot. Any
  event committed between the two reads is replayed to the client, and applying it twice does no harm, so
  nothing is missed.
- **Stream:** each message is `id: <cursor>` plus the event JSON. A `: ping` comment goes out every 15 s.
  - The server closes the stream after `SSE_MAX_MS` (240 s on Vercel, unlimited elsewhere). The browser's
    `EventSource` reconnects with `Last-Event-ID`, and the server replays the events after that cursor.
  - If the browser's own reconnect gives up, the client reopens the stream with `?since=<cursor>`, backing off
    between tries.
- **Hub (one per instance):**
  - Keeps the open streams, each with its own cursor.
  - Wakes when this instance commits a write, and also polls every second to catch writes made on other
    instances.
  - On each wake it runs `events WHERE id > min(cursor)` and sends every stream the events it hasn't seen.
  - Replay after a reconnect and live delivery take the same path.
- **Resync:** if a cursor comes from another epoch (the database was reset) or is older than the oldest event
  still kept, the server sends a `resync` event and the client refetches the board.
- **Retention:**
  - Keep the last 5,000 events. A daily Vercel cron trims the older ones.
  - The same cron keeps the free Supabase project from pausing when it sits idle.

## 9. Client state: confirmed + pending

```
confirmed : Map<id, Task>       last known server truth (from the board fetch, API responses, and events)
tombstones: Set<id>             tasks known to be deleted
pending   : PendingOp[]         in-flight optimistic ops, in order: create | update(patch) | delete
view      = fold(pending, confirmed) → grouped by status, sorted by (position, id)
```

- **User action:** append an op, so the UI updates in the same tick. Then send the request. Requests for the
  same task are sent one after another, never in parallel.
  - **Success:** drop the op and merge the response into `confirmed`.
  - **Failure:** drop the op. That *is* the rollback. Then show an error toast with a **Retry** button.
- **Rollback doesn't restore a snapshot.** So remote changes that arrived while the request was in flight survive.
- **Merge rule:** accept a server copy of a task only if its `updatedAt` is newer than the confirmed copy, and
  ignore tombstoned ids. Responses and events can then arrive in any order and still end in the same state.
- **Edge cases:**
  - A failed create cancels the ops queued after it for that task.
  - A PATCH that gets 404 means someone else deleted the task: remove it and show that message.
  - A DELETE that gets 404 counts as success.
- `GET /api/board` is retried automatically, since it's safe to repeat. Mutations are never retried silently.
  The user sees the rollback and decides whether to retry.

## 10. Not overwriting local work

- **Events never touch pending ops.** They only update `confirmed`, and the pending ops are layered on top, so
  an in-flight change stays on screen. It then settles to the server's merged result.
  - Example: I move a card while someone renames it. I see my move and their new title.
- **While a drag is in progress,** incoming events are queued. They are applied after the drop, once the move
  is registered as a pending op.
- **The drawer keeps a draft for each text field.**
  - Remote changes to fields the user hasn't touched show up live.
  - A field the user is editing keeps their text and shows a "Changed by Diya: use theirs" hint.
- If another user deletes the task that is open in the drawer, the drawer shows a notice rather than vanishing
  mid-edit.
- Each tab recognises its own changes coming back as events by its `clientId`. Changes from other people make the
  card flash briefly.

## 11. UI

```
┌─ Collab Kanban   ● Live   (DS)(KM)                                   [⚙]  [+ New task] ─┐
│  [🔍 Search titles…]   Priority (Low)(Medium)(High)   Assignee [Anyone ▾]   Clear        │
├─ Backlog 4  [+] ─┬─ Todo 3  [+] ─┬─ In Progress 2  [+] ─┬─ Done 3  [+] ─┤
│ ┌──────────────┐ │ ┌───────────┐ │                       │                │
│ │ Fix buffering│ │ │ ...       │ │                       │                │
│ │ ● High    DS │ │ └───────────┘ │                       │                │
│ └──────────────┘ │               │                       │                │
```

- **Cards:** title (search matches highlighted), priority badge, assignee initials, first line of the
  description. A subtle spinner shows while a change is pending.
- **Drawer** (opens from the right):
  - Fields: title, status, priority, assignee (suggestions from existing assignees), description, last
    updated, and delete (asks for confirmation).
  - Selects save on change. Text fields save on blur or Enter.
- **Creating a task:** the header's **New task** button, or a column's **+**, opens the drawer in create mode.
- **Filters:**
  - Title search, case-insensitive.
  - Priority, multi-select.
  - Assignee, multi-select, with an "Unassigned" option.
  - Different filter types narrow the result together (AND). Values within one type widen it (OR).
  - When filters are on, column counts read "shown / total".
- **URL:**
  - `?q=&priority=&assignee=`, with repeated keys for multiple values. Written with `replaceState`, debounced
    by 250 ms.
  - `?task=<id>` opens the drawer. It is written with `pushState`, so Back closes the drawer.
  - Restored on refresh and on back/forward.
- **Header ⚙:** set your display name, and choose a simulated failure rate (server default / 0% / 30% / 100%)
  and extra latency, so reviewers can see a rollback on demand.
- **Status indicators:** a connection badge (Live / Reconnecting / Offline) and toasts (sonner).
- **Libraries:** Vite + React 19, Tailwind v4, `@hello-pangea/dnd`, Radix Dialog/Popover, lucide icons.
  `@hello-pangea/dnd` is a list-based drag-and-drop library made for Kanban boards, with keyboard and
  screen-reader support built in.

## 12. Testing

- **Unit (Vitest):**
  - Position math, filter matching, URL parsing.
  - Store behaviour:
    - An optimistic change shows at once.
    - A rollback keeps a remote change that arrived while the request was in flight.
    - Stale and duplicate events are ignored. Tombstones block events for deleted tasks.
    - Requests for one task run in order. A failed create cancels the ops queued after it.
    - Events are queued during a drag.
- **API (Vitest + supertest on in-memory PGlite):**
  - CRUD, validation, idempotent create, and 404s.
  - Each write records an event.
  - SSE replay via `since` and via `Last-Event-ID`.
  - `resync` on a foreign or too-old cursor.
  - The chaos headers.
- **E2E (Playwright, two browser contexts on one server):**
  - Create, move and delete in tab A all show up in tab B.
  - A forced failure rolls back and shows a toast.
  - Filters survive a reload.
  - The drawer shows the conflict hint.
- **After deploy:** the same flows, run against the Vercel URL.

## 13. Deployment

- **Supabase:**
  - A new free project, `collab-kanban`, in `ap-south-1`.
  - A dedicated login role, `kanban_app`. Its password is set from a SCRAM hash computed locally, so the plain
    password is never sent anywhere except into Vercel's environment variables.
  - The app connects through Supavisor's transaction pooler (port 6543) over TLS.
- **Vercel:**
  - A project linked to the GitHub repo.
  - Environment variables: `DATABASE_URL`, `FAILURE_RATE`, `CRON_SECRET`.
  - `regions: ["bom1"]`, `maxDuration: 300` for `api/index.ts`, a rewrite of `/api/(.*)` to `/api`, and the
    daily cron.
- **GitHub:** a public repo, `rohanjain1648/collab-kanban`.
- **Fallbacks:**
  - If Vercel buffers the Express SSE response, serve `/api/events` from a Web-`Response` stream handler instead.
  - The repo also ships a Dockerfile, so the same server runs on any Node host.

## 14. Builder's calls (made without asking; easy to change)

- **Locations:** the repo lives in `D:\downloads\hoichoi\collab-kanban`, and the GitHub repo is named `collab-kanban`.
- **Identity:** no login. Each browser gets a random friendly display name, which can be edited. Each tab gets
  its own client id.
- **Failures:** default simulated failure rate is 10%, applied to all non-SSE requests.
- **Limits:** the board is capped at 500 tasks. Titles are limited to 200 characters, descriptions to 5,000, and
  assignee names to 60.
- **Docs and attribution:** the design and plan stay in `docs/` as part of the submission. The README names
  Claude Code (Claude Opus 5.5) as the coding agent.
- **Optional extras, built after the core:**
  - Avatars of who is online (presence).
  - Keyboard shortcuts: `/` focuses search, `n` creates a new task.

## 15. Left to the builder

Visual styling details, how the UI splits into components, exact wording, and the seed content.

## 16. Risks

- **SSE streaming through a Vercel Node function:** verify on the first deploy. The fallbacks are in §13.
- **A free Supabase project pauses after about a week idle:** the daily cron query keeps it active.
- **2026 major versions (Vite 8, Vitest 5):** these are newer than the builder's experience. Scaffold and run a
  build plus tests first, and pin back a version if one breaks.
