import { TASK_STATUSES, type TaskStatus } from '@shared/constants';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Toaster } from 'sonner';
import { Board } from './components/Board';
import { FilterBar } from './components/FilterBar';
import { Header } from './components/Header';
import { TaskDrawer, type DrawerState } from './components/TaskDrawer';
import { useFilters, useOpenTaskId } from './hooks/use-url-state';
import { useBoard, useBoardStore } from './store/use-board';

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName);
}

function BoardPlaceholder() {
  return (
    <div role="status" aria-label="Loading the board" className="grid gap-3 px-4 sm:px-6 lg:grid-cols-4">
      {TASK_STATUSES.map((status) => (
        <div key={status} className="rounded-[10px] bg-lane/80 p-2">
          <div className="mx-1.5 mt-1 mb-3 h-4 w-24 rounded bg-line/80" />
          {[0, 1, 2].map((row) => (
            <div key={row} className="mb-2 h-20 animate-pulse rounded-md bg-surface/70 motion-reduce:animate-none" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function App() {
  const store = useBoardStore();
  const board = useBoard();
  const [filters, setFilters] = useFilters();
  const [openTaskId, setOpenTaskId] = useOpenTaskId();
  const [creatingIn, setCreatingIn] = useState<TaskStatus | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const drawer: DrawerState = creatingIn
    ? { mode: 'create', status: creatingIn }
    : openTaskId
      ? { mode: 'view', taskId: openTaskId }
      : null;

  const assignees = useMemo(() => {
    const names = new Set<string>();
    for (const task of board.tasks.values()) if (task.assignee.trim()) names.add(task.assignee.trim());
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [board.tasks]);

  // Shortcuts: "/" focuses search, "n" starts a new task (not while typing or with the drawer open).
  const drawerOpen = drawer !== null;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (drawerOpen || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === 'n') {
        event.preventDefault();
        setCreatingIn('backlog');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  return (
    <div className="min-h-dvh">
      <Header
        connection={board.connection}
        online={board.online}
        selfId={store.clientId}
        onNewTask={() => setCreatingIn('backlog')}
        filterBar={<FilterBar filters={filters} onChange={setFilters} assignees={assignees} searchRef={searchRef} />}
      />

      <main className="pt-4">
        {board.phase === 'loading' && <BoardPlaceholder />}
        {board.phase === 'error' && (
          <div role="alert" className="mx-4 mt-12 max-w-md rounded-lg border border-line bg-surface p-6 sm:mx-auto">
            <p className="text-lg font-semibold">Couldn't load the board.</p>
            <p className="mt-1 text-sm text-muted">{board.loadError}</p>
            <button
              type="button"
              onClick={() => void store.load()}
              className="mt-4 rounded-md bg-ink px-3.5 py-2 text-sm font-semibold text-white hover:bg-ink-soft"
            >
              Try again
            </button>
          </div>
        )}
        {board.phase === 'ready' && (
          <Board filters={filters} onOpenTask={(id) => setOpenTaskId(id)} onCreateInColumn={setCreatingIn} />
        )}
      </main>

      <TaskDrawer
        state={drawer}
        onClose={() => (creatingIn ? setCreatingIn(null) : setOpenTaskId(null))}
        assigneeSuggestions={assignees}
      />
      <Toaster position="bottom-right" closeButton richColors duration={6000} />
    </div>
  );
}
