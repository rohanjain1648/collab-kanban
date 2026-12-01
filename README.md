# Collab Kanban

A collaborative Kanban board. Several people edit the same board, and everyone's changes appear live without a reload. The frontend is React + TypeScript, the API is Node.js (Express) on Postgres, and live updates arrive over a resumable Server-Sent Events stream.

**Live demo:** https://collab-kanban-live.vercel.app
**Repository:** https://github.com/rohanjain1648/collab-kanban

To see collaboration in action, open the demo in two windows (for example a normal and a private window). Then move or edit a card in one and watch it change in the other.

---

## 1. Install and run

You need Node.js 22.

```bash
npm install
npm run dev          # app on http://localhost:5173, API on http://localhost:3001
```

There is no database to install. Without `DATABASE_URL`, the API uses [PGlite](https://pglite.dev), which is Postgres compiled to WebAssembly and embedded in the server. It keeps its data in `.data/pglite` and seeds 12 demo tasks on first run. Set `DATABASE_URL` to use a real Postgres. The SQL is identical.

| Command | What it does |
|---|---|
| `npm test` | Unit, API and component tests (Vitest, 196 tests) |
| `npx playwright install chromium`, then `npm run test:e2e` | End-to-end tests with two browsers on one board |
| `npm run build` | Type-check everything and build the frontend |
| `npm run build:web && SERVE_STATIC=web/dist npm start` | Production-like single server on http://localhost:3001 |
| `docker build -t collab-kanban . && docker run -p 3001:3001 collab-kanban` | The same single server, in a container |

Settings are environment variables, all optional. See [`.env.example`](.env.example). The main ones:
- `DATABASE_URL`
- `FAILURE_RATE` (default `0.1`)
- `LATENCY_MS`
- `ALLOW_CHAOS_HEADERS`
- `SSE_MAX_MS`
- `CRON_SECRET`

## 2. What is complete, and what is not

**Complete: all seven requirements.**

| Requirement | How it works |
|---|---|
| Board | `GET /api/board`, with tasks grouped into Backlog, Todo, In Progress and Done. Create with **New task** or a column's **+**. Edit in the drawer. Delete with a confirmation. |
| Drag and drop | Between columns and within a column, by mouse, touch or keyboard (Space to lift, arrow keys, Space to drop). Saved with `PATCH` carrying `status` and `position`. |
| Search and filters | Title search (literal, case-insensitive), priority (multi-select) and assignee (multi-select, including *Unassigned*). They all combine. |
| Task details | Clicking a card opens a drawer showing title, description, priority, assignee and status. Dropdown-style fields save immediately; text saves when you leave the field. |
| Optimistic updates | Every change shows immediately. If the API fails, the change is undone and a toast offers **Retry**. |
| Real-time collaboration | `GET /api/events` streams created, updated and deleted events. A card changed by someone else flashes with their name. |
| URL state | `?q=`, `?priority=` and `?assignee=` (repeatable), plus `?task=` for the open drawer. Restored on refresh and on back/forward. |

**Also included:**
- The API fails on purpose, with a per-browser control in ⚙ (see [Simulated failures](#simulated-failures)).
- **Who's online:** avatars in the header for everyone connected, including people on other server instances (your own is marked *(you)*).
- A connection badge (Live, Reconnecting or Offline).
- Conflict hints in the drawer.
- Gap-free reconnects.
- Keyboard shortcuts: `/` focuses search, `n` creates a task.

**Not done / known limits:**
- **No login.** Each browser gets a random display name, which you can edit in ⚙. Anyone with the link can edit the board.
- **One board, fixed columns.**
- **Same-field conflicts are last-write-wins.** If two people save the same field, the later save wins. The drawer warns you while you are still typing, but there is no text merge or undo history.
- **No offline queue.** A change made while the API is unreachable is rolled back with an error rather than retried later.
- **Vercel stream limits.** The event stream is closed every 4 minutes on purpose and resumes immediately. An event written by a different serverless instance can take up to about a second to arrive.
- **No list virtualisation.** The board is capped at 500 tasks.

## 3. Optimistic updates and rollback

The client store ([`web/src/store/board-store.ts`](web/src/store/board-store.ts)) keeps the board in two layers:

```
confirmed : the last server truth we know (board fetch, API responses, live events)
pending   : the user's in-flight changes, in order   (create | update(patch) | delete)
screen    = pending changes applied on top of confirmed
```

- **Every action** adds a pending change, so the UI updates in the same tick, and then sends the request. Requests for the same task are chained, so they reach the server in the order the user made them.
- **On success,** the pending change is removed and the server's copy goes into `confirmed`.
- **On failure,** the pending change is simply removed. That *is* the rollback. The card goes back to where `confirmed` says it is, and a toast explains what happened and offers **Retry**.
  - **Why not restore a snapshot?** Rollback never restores a copy taken before the request. A snapshot restore would also wipe out every change other people made while the request was in flight. Here those changes live in `confirmed` and survive. There is a test for exactly this case.
- **Edge cases:**
  - A failed **create** also cancels any edits queued behind it.
  - A `404` on an edit means someone else deleted the task, and the toast says so.
  - A `404` on a delete counts as success.
  - Tasks get their UUID on the client, and `POST` is idempotent for a known id, so retrying a create can't duplicate it.
  - Loading the board is retried automatically, because it is safe to repeat. Changes are never retried silently: the user sees the rollback and chooses whether to retry.

## 4. Real-time events without overwriting local changes

**Server side.** Each write runs in one database transaction under an advisory lock. The transaction updates the task row and appends an event row (`kanban.events`). Because writes run one at a time, event ids commit in order. Each task's `updatedAt` is assigned by the server and always increases, so it serves as the task's version.

**The stream.** `GET /api/events?since=<cursor>` sends every event after the cursor, then continues live.
- The board response includes the cursor, read *before* the tasks, so nothing can fall in the gap between loading the board and connecting.
- When `EventSource` reconnects, it sends `Last-Event-ID` and gets exactly what it missed.
- A cursor from a reset database, or one older than the events still kept, gets a `resync` event, and the client reloads the board.
- On Vercel, each instance also checks the event table every second, so events written by other instances are delivered too.

**Client rules** that keep local work safe:
1. **Events only update `confirmed`, never the pending changes.** An in-flight move or edit stays on screen with the remote change underneath it. For example, I move a card while you rename it, and I see both. When my request finishes, the server's merged result takes over.
2. **Newer wins, by `updatedAt`.** Duplicate events, and an event arriving before or after the HTTP response for the same change, are harmless. Deleted ids are remembered, so a late update can't bring a task back.
3. **`PATCH` sends only the fields that changed.** Two people editing different fields of the same task both keep their changes.
4. **Events are held back during a drag.** They are applied after the drop, once the move is registered, so cards never jump under the pointer.
5. **The drawer keeps a draft of the field you are typing in.** Fields you haven't touched update live. If someone changes the field you're editing, your text stays and a note says *"Kabir changed this while you were editing — Use theirs"*. If someone deletes the task, the drawer says so instead of vanishing, and your text is still there to copy.
6. **Each tab recognises its own events by its client id.** Only other people's changes flash.

## 5. Coding agents used

Built with **Claude Code** (Anthropic's coding agent) running **Claude Opus 5.5**.
- **Planning.** The agent read the brief and proposed an architecture. I (the author) chose the hosting and approved the design. The agent then wrote the design ([`docs/design.md`](docs/design.md)) and a step-by-step plan ([`docs/plan.md`](docs/plan.md)).
- **Building.** It implemented the plan test-first: every module has tests that were seen failing before the code was written. The commit history follows the plan's tasks.
- **Checking.** It checked the UI in a real browser with Playwright screenshots, and deployed the app.

---

## Simulated failures

The brief says *"The API may occasionally fail to test error handling."* The server fails `FAILURE_RATE` of requests (10% by default) with `503 SIMULATED_FAILURE` *before* doing any work, so a failed request never changes data. The live stream, the health check and cron jobs are exempt.

To watch a rollback on purpose, open **⚙ → Simulated failures → Always fail** and drag a card. It snaps back and a toast offers Retry. These settings apply only to your browser: they are sent as `X-Chaos-Failure-Rate` and `X-Chaos-Latency-Ms` headers. **Extra delay** makes the optimistic update easier to see.

## API

| Method | Path | Body | Response |
|---|---|---|---|
| `GET` | `/api/board` | | `200 { columns, tasks, cursor }` |
| `POST` | `/api/tasks` | `{ title, description?, priority?, assignee?, status?, position?, id? }` | `201 Task`, or `200` if that `id` already exists |
| `PATCH` | `/api/tasks/:id` | any of `title, description, priority, assignee, status, position` | `200 Task` |
| `DELETE` | `/api/tasks/:id` | | `204` |
| `GET` | `/api/events` | `?since=<cursor>` or a `Last-Event-ID` header | `text/event-stream` |

- **Tasks** use the brief's shape. `status` is one of `backlog`, `todo`, `in_progress` or `done`. `position` is fractional: a moved card gets the midpoint between its neighbours, so a move rewrites one row, even in a filtered view.
- **Errors** are always `{ "error": { "code", "message" } }`, for example `400 VALIDATION_ERROR` or `404 TASK_NOT_FOUND`.
- **Stream messages** are `id: <epoch>.<n>` plus `data: {"type":"task.updated","task":{…},"changed":["status"],"actor":{"clientId":"…","name":"Diya"}}`. There are also `event: ready`, `event: resync` and `event: presence` (the list of connected tabs; a stream opened with `?clientId=&name=` appears in it) messages, and a `: ping` every 15 seconds.

## Architecture

**System overview.** The same Express app runs as one Vercel Function in production, or as a standalone Node server locally and in Docker.

```mermaid
flowchart LR
  subgraph Browser["Browser tab (React)"]
    UI["Board · Drawer · Filters<br/>(filters and open task live in the URL)"]
    Store["BoardStore<br/>confirmed + pending ops"]
    RT["Realtime client<br/>(EventSource)"]
    UI -- "user action" --> Store
    Store -- "view = pending applied on confirmed" --> UI
    RT -- "events / presence / resync" --> Store
  end

  subgraph API["Express app (Vercel Function, bom1)"]
    REST["REST routes<br/>GET /api/board · POST/PATCH/DELETE /api/tasks"]
    Chaos["Simulated failures<br/>(503 before any work)"]
    Service["BoardService<br/>one transaction per write"]
    SSE["GET /api/events<br/>(resumable SSE)"]
    Hub["EventHub<br/>tails the event log"]
    Presence["PresenceTracker<br/>who's online"]
    Chaos --> REST --> Service
    Service -- "commit → wake" --> Hub
    Hub --> SSE
    Presence --> SSE
  end

  subgraph DB["Postgres (Supabase ap-south-1 · PGlite locally)"]
    Tasks[("kanban.tasks")]
    Events[("kanban.events<br/>append-only log")]
    Online[("kanban.presence")]
  end

  Store -- "HTTP + X-Client-Id" --> Chaos
  Service -- "task row + event row<br/>under advisory lock" --> Tasks
  Service --> Events
  Hub -- "read events after cursor<br/>(instant locally, 1 s poll across instances)" --> Events
  Presence --> Online
  SSE -- "id: epoch.n + event JSON" --> RT
```

**One change, end to end.** How an optimistic move reaches another user, and how a failure rolls back.

```mermaid
sequenceDiagram
  autonumber
  participant A as Alice's tab
  participant API as Express API
  participant DB as Postgres
  participant B as Bob's tab
  A->>A: drag card → add pending op (UI updates instantly)
  A->>API: PATCH /api/tasks/:id {status, position}
  alt request succeeds
    API->>DB: BEGIN · advisory lock · update task · insert event · COMMIT
    API-->>A: 200 task (newer updatedAt)
    A->>A: drop pending op, merge server copy into confirmed
    DB-->>API: hub reads new event
    API-->>B: SSE id: epoch.n, task.updated
    B->>B: merge into confirmed if newer — Bob's own pending ops stay on top
  else request fails (e.g. simulated 503)
    API-->>A: 503 SIMULATED_FAILURE
    A->>A: drop pending op = rollback (others' changes kept) + toast with Retry
  end
```

```
shared/   types, zod schemas, column constants, position maths, cursor format (used by client and server)
server/   Express app, database adapters (pg / PGlite), board service, event hub, SSE, failure simulation
web/      React app: store (optimistic state + live events), board and drag-and-drop, drawer, filters
api/      Vercel entry that reuses the Express app
e2e/      Playwright tests
docs/     design and implementation plan
```

**Why these choices:**
- **Postgres everywhere.** PGlite locally, Supabase in production, one dialect.
- **An event log, not an in-memory broadcast.** It survives serverless instances, restarts and dropped connections.
- **Fractional positions.** Moving a card updates exactly one task.

## Tests

- **196 Vitest tests** cover:
  - Shared rules.
  - The board service, run on a real embedded Postgres.
  - The REST API and the SSE stream, including replay, resync, heartbeats and stream duration.
  - The client store's concurrency cases (rollback that keeps others' changes, stale and duplicate events, ordering, drag buffering, resync).
  - URL state and filters.
  - The React components.
- **4 Playwright tests** use two browser contexts on one board:
  - Live create, move and delete, and each tab seeing the other in the online avatars.
  - A forced server failure rolling back with a toast.
  - Filters restored after a reload.
  - A conflict hint that keeps unsaved text.

Run them against the deployment with `BASE_URL=<url> npx playwright test`.

## Deployment

**Vercel:**
- The built frontend is served as static files, and `/api/*` runs the Express app as one function in `bom1` (Mumbai).
- `maxDuration` is 300 s. Event streams end after 240 s and reconnect without losing anything.
- A daily cron trims old events.

**Database:** a Supabase Postgres in `ap-south-1`, reached through the transaction pooler.

**Environment variables:** `DATABASE_URL`, `CRON_SECRET` and `FAILURE_RATE`. See [`vercel.json`](vercel.json).
