import { Draggable, Droppable } from '@hello-pangea/dnd';
import type { TaskStatus } from '@shared/constants';
import type { Task } from '@shared/types';
import { Plus } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { RemoteChange } from '../store/board-store';
import { PRIORITY_LABEL } from './PriorityBadge';
import { TaskCard } from './TaskCard';

export function Column({
  id,
  title,
  tasks,
  total,
  filtering,
  query,
  pendingTaskIds,
  remoteChanges,
  onOpenTask,
  onCreate,
}: {
  id: TaskStatus;
  title: string;
  /** Visible tasks, in order. */
  tasks: Task[];
  /** All tasks in the column, before filtering. */
  total: number;
  filtering: boolean;
  query: string;
  pendingTaskIds: ReadonlySet<string>;
  remoteChanges: ReadonlyMap<string, RemoteChange>;
  onOpenTask(id: string): void;
  onCreate(): void;
}) {
  const headingId = `column-${id}`;
  const count = filtering ? `${tasks.length} of ${total}` : String(total);

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-[17rem] flex-col rounded-[10px] bg-lane/80 p-2 lg:min-w-0"
    >
      <header className="flex items-baseline gap-2 px-1.5 pt-1 pb-2.5">
        <h2 id={headingId} className="text-[19px] leading-none font-bold tracking-tight font-stretch-condensed">
          {title}
        </h2>
        <span className="text-sm font-medium text-muted tabular-nums">{count}</span>
        <button
          type="button"
          onClick={onCreate}
          aria-label={`Add a task to ${title}`}
          className="ml-auto grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <Plus aria-hidden className="size-4" />
        </button>
      </header>

      <Droppable droppableId={id}>
        {(drop, dropState) => (
          <ol
            ref={drop.innerRef}
            {...drop.droppableProps}
            className={`min-h-24 flex-1 rounded-md px-0.5 pt-0.5 transition-colors ${
              dropState.isDraggingOver ? 'bg-cobalt-soft/60' : ''
            }`}
          >
            {tasks.map((task, index) => (
              <Draggable key={task.id} draggableId={task.id} index={index}>
                {(drag, dragState) => (
                  <li ref={drag.innerRef} {...drag.draggableProps} className="mb-2">
                    <div
                      {...drag.dragHandleProps}
                      aria-label={`${task.title}. ${PRIORITY_LABEL[task.priority]} priority, ${
                        task.assignee ? `assigned to ${task.assignee}` : 'unassigned'
                      }. Press Enter to open.`}
                      onClick={() => onOpenTask(task.id)}
                      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                        if (event.key === 'Enter') onOpenTask(task.id);
                      }}
                      className="cursor-grab rounded-md outline-offset-2 active:cursor-grabbing"
                    >
                      <TaskCard
                        task={task}
                        query={query}
                        pending={pendingTaskIds.has(task.id)}
                        remote={remoteChanges.get(task.id)}
                        dragging={dragState.isDragging}
                      />
                    </div>
                  </li>
                )}
              </Draggable>
            ))}
            {drop.placeholder}
            {tasks.length === 0 && !dropState.isDraggingOver && (
              <li className="px-2 py-6 text-center text-[13px] text-muted">
                {total === 0 ? 'No tasks yet' : 'No matching tasks'}
              </li>
            )}
          </ol>
        )}
      </Droppable>
    </section>
  );
}
