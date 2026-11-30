import type { Task } from '@shared/types';
import { LoaderCircle } from 'lucide-react';
import type { CSSProperties } from 'react';
import { colorFor } from '../lib/format';
import type { RemoteChange } from '../store/board-store';
import { Avatar } from './Avatar';
import { Highlight } from './Highlight';
import { PRIORITY_COLOR, PriorityBadge } from './PriorityBadge';

/** How long a card stays marked after someone else changes it. */
const FLASH_MS = 2000;

export function TaskCard({
  task,
  query,
  pending,
  remote,
  dragging,
}: {
  task: Task;
  query: string;
  pending: boolean;
  remote: RemoteChange | undefined;
  dragging: boolean;
}) {
  const showRemote = remote !== undefined && remote.kind !== 'deleted' && Date.now() - remote.at < FLASH_MS;
  const remoteColor = colorFor(remote?.actorName ?? 'someone');

  return (
    <article
      data-task-id={task.id}
      aria-busy={pending || undefined}
      className={`relative overflow-visible rounded-md border bg-surface py-2.5 pr-3 pl-4 transition-shadow ${
        dragging ? 'border-ink-soft/40 shadow-lg shadow-ink/15' : 'border-line hover:border-ink-soft/30'
      }`}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1 rounded-l-md"
        style={{ background: PRIORITY_COLOR[task.priority] }}
      />

      <h3 className="pr-4 text-[15px] leading-snug font-medium text-ink [overflow-wrap:anywhere]">
        <Highlight text={task.title} query={query} />
      </h3>
      {task.description && (
        <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-muted [overflow-wrap:anywhere]">
          {task.description}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <PriorityBadge priority={task.priority} />
        {task.assignee ? (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
            <Avatar name={task.assignee} />
            <span className="truncate">{task.assignee}</span>
          </span>
        ) : (
          <span className="text-xs text-muted">Unassigned</span>
        )}
      </div>

      {pending && (
        <LoaderCircle aria-label="Saving" className="absolute top-2.5 right-2 size-3.5 animate-spin text-muted" />
      )}

      {showRemote && (
        <>
          <span
            key={`ring-${remote.at}`}
            aria-hidden
            className="remote-ring pointer-events-none absolute -inset-px rounded-md"
            style={{ '--flash-color': remoteColor } as CSSProperties}
          />
          <span
            key={`tag-${remote.at}`}
            className="remote-tag pointer-events-none absolute -top-2.5 right-3 rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold text-white"
            style={{ background: remoteColor }}
          >
            {remote.actorName ?? 'Someone'}
          </span>
        </>
      )}
    </article>
  );
}
