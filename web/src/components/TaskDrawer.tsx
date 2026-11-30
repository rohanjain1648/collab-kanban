import * as Dialog from '@radix-ui/react-dialog';
import { COLUMNS, LIMITS, PRIORITIES, type Priority, type TaskStatus } from '@shared/constants';
import { positionBetween } from '@shared/position';
import type { TaskPatch } from '@shared/schemas';
import type { Task } from '@shared/types';
import { Trash2, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { timeAgo } from '../lib/format';
import type { BoardStore } from '../store/board-store';
import { useBoard, useBoardStore } from '../store/use-board';
import { hasConflict, isDirty, type DraftField, type FieldDraft } from './drawer-draft';
import { PRIORITY_COLOR, PRIORITY_LABEL } from './PriorityBadge';

export type DrawerState = { mode: 'view'; taskId: string } | { mode: 'create'; status: TaskStatus } | null;

export function TaskDrawer({
  state,
  onClose,
  assigneeSuggestions,
}: {
  state: DrawerState;
  onClose(): void;
  assigneeSuggestions: string[];
}) {
  const suggestionsId = useId();
  return (
    <Dialog.Root
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/20 data-[state=open]:animate-[fade-in_160ms_ease-out] motion-reduce:animate-none" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // First Escape in a field with unsaved text reverts the text; the next one closes the drawer.
            if ((document.activeElement as HTMLElement | null)?.dataset.dirty) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            const target = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-autofocus]');
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col bg-surface shadow-2xl shadow-ink/20 outline-none data-[state=open]:animate-[drawer-in_220ms_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:animate-none"
        >
          {state?.mode === 'create' && (
            <CreateForm key={`create-${state.status}`} initialStatus={state.status} onDone={onClose} suggestionsId={suggestionsId} />
          )}
          {state?.mode === 'view' && (
            <TaskEditor key={state.taskId} taskId={state.taskId} onClose={onClose} suggestionsId={suggestionsId} />
          )}
          <datalist id={suggestionsId}>
            {assigneeSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DrawerHeader({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
      <Dialog.Title className="text-[17px] font-bold tracking-tight font-stretch-condensed">{title}</Dialog.Title>
      <Dialog.Close
        aria-label="Close drawer"
        className="ml-auto grid size-8 place-items-center rounded-md text-muted transition-colors hover:bg-paper hover:text-ink"
      >
        <X aria-hidden className="size-4" />
      </Dialog.Close>
    </div>
  );
}

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-semibold text-ink-soft">
      {children}
    </label>
  );
}

function Segmented<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  disabled,
}: {
  legend: string;
  name: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; swatch?: string }>;
  onChange(value: T): void;
  disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-soft">{legend}</legend>
      <div className="flex flex-wrap gap-1 rounded-lg bg-paper p-1">
        {options.map((option) => (
          <label key={option.value} className="flex-1">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="peer sr-only"
            />
            <span className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-muted transition-colors peer-checked:bg-surface peer-checked:text-ink peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-cobalt peer-disabled:cursor-not-allowed hover:text-ink">
              {option.swatch && (
                <span aria-hidden className="size-2 rounded-[2px]" style={{ background: option.swatch }} />
              )}
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const STATUS_OPTIONS = COLUMNS.map((column) => ({ value: column.id, label: column.title }));
const PRIORITY_OPTIONS = PRIORITIES.map((priority) => ({
  value: priority,
  label: PRIORITY_LABEL[priority],
  swatch: PRIORITY_COLOR[priority],
}));

const inputClass =
  'w-full rounded-md border border-line bg-surface px-3 py-2 text-[15px] text-ink placeholder:text-muted/70 transition-colors hover:border-ink-soft/40 focus:border-cobalt focus:outline-none focus:ring-2 focus:ring-cobalt/20 disabled:bg-paper disabled:text-muted';

/** Saves a text draft if it still differs from the task (titles must not be blank). */
function saveDraft(store: BoardStore, taskId: string, field: DraftField, draft: FieldDraft): void {
  const latest = store.getSnapshot().tasks.get(taskId);
  if (!latest) return;
  const value = field === 'description' ? draft.value : draft.value.trim();
  if (field === 'title' && value === '') return;
  if (value !== latest[field]) store.updateTask(taskId, { [field]: value } as TaskPatch);
}

/** Edits an existing task: selects save on change, text saves on blur, conflicts are surfaced. */
function TaskEditor({ taskId, onClose, suggestionsId }: { taskId: string; onClose(): void; suggestionsId: string }) {
  const store = useBoardStore();
  const board = useBoard();
  const task = board.tasks.get(taskId);
  const remote = board.remoteChanges.get(taskId);
  const lastSeen = useRef<Task | undefined>(task);
  if (task) lastSeen.current = task;

  const [drafts, setDrafts] = useState<Partial<Record<DraftField, FieldDraft>>>({});
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const ids = { title: useId(), description: useId(), assignee: useId() };
  const fieldRefs: Record<DraftField, RefObject<HTMLInputElement | HTMLTextAreaElement | null>> = {
    title: useRef(null),
    description: useRef(null),
    assignee: useRef(null),
  };

  // Unsaved text is saved if the drawer closes without the field losing focus first (e.g. Escape).
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  useEffect(
    () => () => {
      for (const [field, draft] of Object.entries(draftsRef.current) as Array<[DraftField, FieldDraft]>) {
        if (isDirty(draft)) saveDraft(store, taskId, field, draft);
      }
    },
    [store, taskId],
  );

  const shown = task ?? lastSeen.current;
  if (!shown) {
    return (
      <>
        <DrawerHeader title="Task" />
        <div className="flex flex-1 flex-col items-start gap-4 px-5 py-6">
          <p className="text-[15px] text-ink-soft">
            {board.phase === 'loading' ? 'Loading the task…' : 'This task no longer exists.'}
          </p>
          {board.phase !== 'loading' && (
            <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-paper">
              Close
            </button>
          )}
        </div>
      </>
    );
  }

  const deleted = !task;
  const deletedBy = remote?.kind === 'deleted' ? remote.actorName : null;

  function valueOf(field: DraftField): string {
    const draft = drafts[field];
    return isDirty(draft) ? draft.value : shown![field];
  }

  function edit(field: DraftField, value: string) {
    setDrafts((current) => {
      const previous = current[field];
      return { ...current, [field]: { value, base: isDirty(previous) ? previous.base : shown![field] } };
    });
  }

  function discard(field: DraftField) {
    setDrafts(({ [field]: _discarded, ...rest }) => rest);
  }

  function commit(field: DraftField) {
    const draft = drafts[field];
    if (!draft) return;
    discard(field);
    if (!deleted) saveDraft(store, taskId, field, draft);
  }

  /** Saves on blur, except when focus moves to this field's "Use theirs" button. */
  const onFieldBlur = (field: DraftField) => (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if ((event.relatedTarget as HTMLElement | null)?.dataset.useTheirs === field) return;
    commit(field);
  };

  function conflictNote(field: DraftField) {
    if (!hasConflict(drafts[field], shown![field])) return null;
    const who = remote?.kind === 'updated' && remote.fields.includes(field) ? remote.actorName : null;
    return (
      <p role="status" className="mt-1.5 flex flex-wrap items-center gap-x-2 rounded-md bg-cobalt-soft px-2.5 py-1.5 text-[13px] text-ink">
        {who ?? 'Someone else'} changed this while you were editing.
        <button
          type="button"
          data-use-theirs={field}
          onClick={() => {
            discard(field);
            fieldRefs[field].current?.focus();
          }}
          onBlur={(event) => {
            // Moving on without choosing keeps (and saves) what the user typed.
            if (event.relatedTarget !== fieldRefs[field].current) commit(field);
          }}
          className="font-semibold text-cobalt underline-offset-2 hover:underline"
        >
          Use theirs
        </button>
      </p>
    );
  }

  const onTextKey = (field: DraftField) => (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (field !== 'description' || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
    if (event.key === 'Escape' && isDirty(drafts[field])) {
      event.stopPropagation();
      discard(field);
    }
  };

  function changeStatus(status: TaskStatus) {
    // From the drawer, a task changing column goes to the top of its new column.
    store.moveTask(taskId, status, positionBetween(undefined, board.columns[status][0]?.position));
  }

  return (
    <>
      <DrawerHeader title="Task" />
      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {deleted && (
          <div role="alert" className="rounded-md border border-high/30 bg-high/10 px-3 py-2.5 text-[13px] text-ink">
            <p className="font-semibold">{deletedBy ? `${deletedBy} deleted this task.` : 'This task was deleted.'}</p>
            <p className="mt-0.5 text-ink-soft">Anything you typed is still here if you want to copy it.</p>
          </div>
        )}

        <div>
          <FieldLabel htmlFor={ids.title}>Title</FieldLabel>
          <input
            ref={fieldRefs.title as RefObject<HTMLInputElement | null>}
            id={ids.title}
            value={valueOf('title')}
            maxLength={LIMITS.title}
            readOnly={deleted}
            data-dirty={isDirty(drafts.title) || undefined}
            onChange={(event) => edit('title', event.target.value)}
            onBlur={onFieldBlur('title')}
            onKeyDown={onTextKey('title')}
            className={`${inputClass} text-lg font-semibold`}
          />
          {conflictNote('title')}
        </div>

        <Segmented legend="Status" name="status" value={shown.status} options={STATUS_OPTIONS} onChange={changeStatus} disabled={deleted} />
        <Segmented
          legend="Priority"
          name="priority"
          value={shown.priority}
          options={PRIORITY_OPTIONS}
          onChange={(priority: Priority) => store.updateTask(taskId, { priority })}
          disabled={deleted}
        />

        <div>
          <FieldLabel htmlFor={ids.assignee}>Assignee</FieldLabel>
          <input
            ref={fieldRefs.assignee as RefObject<HTMLInputElement | null>}
            id={ids.assignee}
            list={suggestionsId}
            value={valueOf('assignee')}
            maxLength={LIMITS.assignee}
            placeholder="Unassigned"
            readOnly={deleted}
            data-dirty={isDirty(drafts.assignee) || undefined}
            onChange={(event) => edit('assignee', event.target.value)}
            onBlur={onFieldBlur('assignee')}
            onKeyDown={onTextKey('assignee')}
            className={inputClass}
          />
          {conflictNote('assignee')}
        </div>

        <div>
          <FieldLabel htmlFor={ids.description}>Description</FieldLabel>
          <textarea
            ref={fieldRefs.description as RefObject<HTMLTextAreaElement | null>}
            id={ids.description}
            value={valueOf('description')}
            maxLength={LIMITS.description}
            rows={6}
            placeholder="Add details, links or acceptance criteria"
            readOnly={deleted}
            data-dirty={isDirty(drafts.description) || undefined}
            onChange={(event) => edit('description', event.target.value)}
            onBlur={onFieldBlur('description')}
            onKeyDown={onTextKey('description')}
            className={`${inputClass} resize-y leading-relaxed`}
          />
          {conflictNote('description')}
        </div>

        <p className="text-[13px] text-muted">
          Updated {timeAgo(shown.updatedAt)}. Changes save as you go.
        </p>
      </div>

      {!deleted && (
        <div className="border-t border-line px-5 py-3.5">
          {confirmingDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto text-sm font-medium text-ink">Delete this task for everyone?</p>
              <button type="button" onClick={() => setConfirmingDelete(false)} className="rounded-md px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-paper">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  store.deleteTask(taskId);
                  onClose();
                }}
                className="rounded-md bg-high px-3 py-1.5 text-sm font-semibold text-white hover:bg-high/90"
              >
                Yes, delete it
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-high/10 hover:text-high"
            >
              <Trash2 aria-hidden className="size-4" />
              Delete task
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** Creates a task; it appears on the board immediately and the drawer closes. */
function CreateForm({ initialStatus, onDone, suggestionsId }: { initialStatus: TaskStatus; onDone(): void; suggestionsId: string }) {
  const store = useBoardStore();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [assignee, setAssignee] = useState('');
  const [status, setStatus] = useState<TaskStatus>(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), titleError: useId(), description: useId(), assignee: useId() };

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (submitted.current) return;
    if (!title.trim()) {
      setError('Give the task a title.');
      titleRef.current?.focus();
      return;
    }
    submitted.current = true;
    store.createTask({ title, description, priority, assignee, status });
    onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col" noValidate>
      <DrawerHeader title="New task" />
      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <div>
          <FieldLabel htmlFor={ids.title}>Title</FieldLabel>
          <input
            ref={titleRef}
            id={ids.title}
            data-autofocus
            value={title}
            maxLength={LIMITS.title}
            placeholder="What needs doing?"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? ids.titleError : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
            className={`${inputClass} text-lg font-semibold`}
          />
          {error && (
            <p id={ids.titleError} className="mt-1.5 text-[13px] font-medium text-high">
              {error}
            </p>
          )}
        </div>

        <Segmented
          legend="Status"
          name="new-status"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(value: TaskStatus) => setStatus(value)}
        />
        <Segmented
          legend="Priority"
          name="new-priority"
          value={priority}
          options={PRIORITY_OPTIONS}
          onChange={(value: Priority) => setPriority(value)}
        />

        <div>
          <FieldLabel htmlFor={ids.assignee}>Assignee</FieldLabel>
          <input
            id={ids.assignee}
            list={suggestionsId}
            value={assignee}
            maxLength={LIMITS.assignee}
            placeholder="Unassigned"
            onChange={(event) => setAssignee(event.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <FieldLabel htmlFor={ids.description}>Description</FieldLabel>
          <textarea
            id={ids.description}
            value={description}
            maxLength={LIMITS.description}
            rows={6}
            placeholder="Add details, links or acceptance criteria"
            onChange={(event) => setDescription(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
            }}
            className={`${inputClass} resize-y leading-relaxed`}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">
        <Dialog.Close type="button" className="rounded-md px-3.5 py-2 text-sm font-medium text-ink-soft hover:bg-paper">
          Cancel
        </Dialog.Close>
        <button type="submit" className="rounded-md bg-ink px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ink-soft">
          Create task
        </button>
      </div>
    </form>
  );
}
