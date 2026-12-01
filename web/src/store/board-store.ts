import type { Priority, TaskStatus } from '@shared/constants';
import { positionBetween } from '@shared/position';
import type { TaskPatch } from '@shared/schemas';
import type { BoardEvent, BoardResponse, Presence, Task, TaskField } from '@shared/types';
import { ApiError, type ApiClient } from '../lib/api';
import {
  deriveTasks,
  EMPTY_BOARD,
  groupByStatus,
  mergeServerTask,
  removeServerTask,
  type BoardData,
  type PendingOp,
} from './board-state';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface Notifier {
  error(message: string, retry?: () => void): void;
}

/** The latest change another person made to a task (drives card flashes and drawer hints). */
export interface RemoteChange {
  at: number;
  actorName: string | null;
  kind: 'created' | 'updated' | 'deleted';
  fields: TaskField[];
}

export interface BoardSnapshot {
  phase: 'loading' | 'ready' | 'error';
  loadError: string | null;
  tasks: ReadonlyMap<string, Task>;
  columns: Record<TaskStatus, Task[]>;
  pendingTaskIds: ReadonlySet<string>;
  connection: ConnectionStatus;
  cursor: string | null;
  remoteChanges: ReadonlyMap<string, RemoteChange>;
  /** Tabs connected to the live stream right now (including this one). */
  online: readonly Presence[];
}

export interface NewTaskInput {
  title: string;
  description?: string;
  priority?: Priority;
  assignee?: string;
  status: TaskStatus;
}

type Verb = 'create' | 'move' | 'save' | 'delete';

const MAX_REMOTE_CHANGES = 200;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function shortTitle(title: string): string {
  return title.length > 40 ? `${title.slice(0, 39)}â€¦` : title;
}

function failureMessage(verb: Verb, title: string, error: ApiError): string {
  const name = `"${shortTitle(title)}"`;
  if (error.status === 400) return `Couldn't save ${name}: ${error.message}`;
  if (error.code === 'BOARD_FULL') return `Couldn't create ${name}: ${error.message}`;
  switch (verb) {
    case 'create':
      return `Couldn't create ${name}. It was removed from the board.`;
    case 'move':
      return `Couldn't move ${name}. It's back where it was.`;
    case 'delete':
      return `Couldn't delete ${name}. It's back on the board.`;
    case 'save':
      return `Couldn't save changes to ${name}. They were undone.`;
  }
}

function asApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server.');
}

/**
 * Client-side board state with optimistic updates.
 *
 * Every user action appends a PendingOp (the UI updates in the same tick) and sends its request;
 * requests for the same task are chained so they reach the server in order. Success confirms the
 * server's copy; failure simply drops the op, which rolls the UI back without disturbing changes
 * that other people made in the meantime (those live in `confirmed`). Live events only ever update
 * `confirmed`, so they never overwrite a change that is still in flight.
 */
export class BoardStore {
  private data: BoardData = EMPTY_BOARD;
  private phase: BoardSnapshot['phase'] = 'loading';
  private loadError: string | null = null;
  private connection: ConnectionStatus = 'connecting';
  private online: readonly Presence[] = [];
  private cursor: string | null = null;
  private readonly remoteChanges = new Map<string, RemoteChange>();
  private readonly chains = new Map<string, Promise<void>>();
  private readonly cancelled = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private dragging = false;
  private buffered: Array<{ event: BoardEvent; cursor: string }> = [];
  private resyncAfterDrag = false;
  private opCounter = 0;
  private snapshot: BoardSnapshot;

  constructor(
    private readonly deps: {
      api: ApiClient;
      clientId: string;
      notify: Notifier;
      now?: () => number;
      retryDelaysMs?: number[];
    },
  ) {
    this.snapshot = this.buildSnapshot();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BoardSnapshot => this.snapshot;

  /** Fetches the board, retrying (GET is safe to repeat) before reporting an error. */
  async load(): Promise<void> {
    this.phase = 'loading';
    this.loadError = null;
    this.emit();
    try {
      this.replaceConfirmed(await this.fetchBoardWithRetry());
      this.phase = 'ready';
    } catch (error) {
      this.phase = 'error';
      this.loadError = asApiError(error).message;
    }
    this.emit();
  }

  /** Refetches the board (after the event stream says we missed too much). Pending ops stay on top. */
  async resync(): Promise<void> {
    if (this.dragging) {
      this.resyncAfterDrag = true;
      return;
    }
    try {
      this.replaceConfirmed(await this.fetchBoardWithRetry());
      this.emit();
    } catch {
      // Keep showing what we have; the next reconnect will try again.
    }
  }

  createTask(input: NewTaskInput): string {
    const id = crypto.randomUUID();
    const first = this.snapshot.columns[input.status][0];
    const task: Task = {
      id,
      title: input.title.trim(),
      description: input.description ?? '',
      priority: input.priority ?? 'medium',
      assignee: (input.assignee ?? '').trim(),
      status: input.status,
      position: positionBetween(undefined, first?.position),
      updatedAt: new Date(this.now()).toISOString(),
    };
    const op: PendingOp = { opId: this.nextOpId(), taskId: id, kind: 'create', task };
    const { updatedAt: _ignored, ...request } = task;
    this.enqueue(op, 'create', task.title, () => this.deps.api.createTask(request));
    return id;
  }

  updateTask(id: string, patch: TaskPatch): void {
    this.sendUpdate(id, patch, patch.status !== undefined || patch.position !== undefined ? 'move' : 'save');
  }

  moveTask(id: string, status: TaskStatus, position: number): void {
    this.sendUpdate(id, { status, position }, 'move');
  }

  deleteTask(id: string): void {
    const current = this.snapshot.tasks.get(id);
    if (!current) return;
    const op: PendingOp = { opId: this.nextOpId(), taskId: id, kind: 'delete' };
    this.enqueue(op, 'delete', current.title, () => this.deps.api.deleteTask(id));
  }

  /** Applies a live event (buffered while a drag is in progress so cards don't move under the pointer). */
  applyEvent(event: BoardEvent, cursor: string): void {
    if (this.dragging) {
      this.buffered.push({ event, cursor });
      return;
    }
    this.applyEventNow(event, cursor);
    this.emit();
  }

  /** This tab's id (its own events and presence entry carry it). */
  get clientId(): string {
    return this.deps.clientId;
  }

  setPresence(online: readonly Presence[]): void {
    this.online = online;
    this.emit();
  }

  setConnection(status: ConnectionStatus): void {
    if (status === this.connection) return;
    this.connection = status;
    this.emit();
  }

  beginDrag(): void {
    this.dragging = true;
  }

  endDrag(): void {
    this.dragging = false;
    const queued = this.buffered;
    this.buffered = [];
    for (const { event, cursor } of queued) this.applyEventNow(event, cursor);
    if (queued.length > 0) this.emit();
    if (this.resyncAfterDrag) {
      this.resyncAfterDrag = false;
      void this.resync();
    }
  }

  private sendUpdate(id: string, patch: TaskPatch, verb: Verb): void {
    const current = this.snapshot.tasks.get(id);
    if (!current) return;
    const changes = Object.fromEntries(
      Object.entries(patch).filter(([field, value]) => value !== undefined && current[field as keyof Task] !== value),
    ) as TaskPatch;
    if (Object.keys(changes).length === 0) return;
    // A position only means something within a column: keep it with a status change even if the number matches.
    if (changes.status !== undefined && patch.position !== undefined) changes.position = patch.position;
    const op: PendingOp = { opId: this.nextOpId(), taskId: id, kind: 'update', patch: changes };
    this.enqueue(op, verb, current.title, () => this.deps.api.updateTask(id, changes));
  }

  private enqueue(op: PendingOp, verb: Verb, title: string, send: () => Promise<Task | void>): void {
    this.data = { ...this.data, pending: [...this.data.pending, op] };
    this.emit();

    const previous = this.chains.get(op.taskId) ?? Promise.resolve();
    const run = previous.then(async () => {
      if (this.cancelled.delete(op.opId)) return;
      try {
        this.settle(op, await send());
      } catch (error) {
        this.fail(op, verb, title, send, asApiError(error));
      }
    });
    this.chains.set(op.taskId, run);
    void run.finally(() => {
      if (this.chains.get(op.taskId) === run) this.chains.delete(op.taskId);
    });
  }

  private settle(op: PendingOp, result: Task | void): void {
    this.data = { ...this.data, pending: this.data.pending.filter((p) => p.opId !== op.opId) };
    if (op.kind === 'delete') this.data = removeServerTask(this.data, op.taskId);
    else if (result) this.data = mergeServerTask(this.data, result);
    this.emit();
  }

  private fail(op: PendingOp, verb: Verb, title: string, send: () => Promise<Task | void>, error: ApiError): void {
    const gone = error.status === 404;
    // A failed create (or a task that no longer exists) takes its queued follow-ups with it.
    const dropFollowUps = op.kind === 'create' || gone;
    const pending = this.data.pending.filter((p) => {
      if (p.opId === op.opId) return false;
      if (dropFollowUps && p.taskId === op.taskId) {
        this.cancelled.add(p.opId);
        return false;
      }
      return true;
    });
    this.data = { ...this.data, pending };

    if (gone) {
      this.data = removeServerTask(this.data, op.taskId);
      this.emit();
      if (op.kind !== 'delete') this.deps.notify.error(`"${shortTitle(title)}" was deleted by someone else.`);
      return;
    }

    this.emit();
    this.deps.notify.error(failureMessage(verb, title, error), () => {
      // Re-send the same intent as a fresh optimistic op (creates reuse the id, so this is idempotent).
      this.enqueue({ ...op, opId: this.nextOpId() }, verb, title, send);
    });
  }

  private applyEventNow(event: BoardEvent, cursor: string): void {
    if (cursor) this.cursor = cursor;
    if (event.type === 'task.deleted') this.data = removeServerTask(this.data, event.taskId);
    else this.data = mergeServerTask(this.data, event.task);

    const { clientId, name } = event.actor;
    if (clientId !== null && clientId !== this.deps.clientId) {
      const taskId = event.type === 'task.deleted' ? event.taskId : event.task.id;
      this.remoteChanges.delete(taskId);
      this.remoteChanges.set(taskId, {
        at: this.now(),
        actorName: name,
        kind: event.type === 'task.created' ? 'created' : event.type === 'task.updated' ? 'updated' : 'deleted',
        fields: event.type === 'task.updated' ? event.changed : [],
      });
      if (this.remoteChanges.size > MAX_REMOTE_CHANGES) {
        const oldest = this.remoteChanges.keys().next().value;
        if (oldest !== undefined) this.remoteChanges.delete(oldest);
      }
    }
  }

  private replaceConfirmed(board: BoardResponse): void {
    this.data = { ...this.data, confirmed: new Map(board.tasks.map((task) => [task.id, task])) };
    this.cursor = board.cursor;
  }

  private async fetchBoardWithRetry(): Promise<BoardResponse> {
    const delays = this.deps.retryDelaysMs ?? [500, 1000, 2000];
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.deps.api.getBoard();
      } catch (error) {
        const delay = delays[attempt];
        if (delay === undefined) throw error;
        await sleep(delay);
      }
    }
  }

  private nextOpId(): string {
    this.opCounter += 1;
    return `op-${this.opCounter}`;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private buildSnapshot(): BoardSnapshot {
    const tasks = deriveTasks(this.data);
    return {
      phase: this.phase,
      loadError: this.loadError,
      tasks,
      columns: groupByStatus(tasks.values()),
      pendingTaskIds: new Set(this.data.pending.map((op) => op.taskId)),
      connection: this.connection,
      cursor: this.cursor,
      remoteChanges: new Map(this.remoteChanges),
      online: this.online,
    };
  }
}
