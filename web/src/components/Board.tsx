import { DragDropContext, type DropResult } from '@hello-pangea/dnd';
import { COLUMNS, TASK_STATUSES, type TaskStatus } from '@shared/constants';
import type { Task } from '@shared/types';
import { useMemo } from 'react';
import { isFiltering, matchesFilters, type Filters } from '../lib/filters';
import { useBoard, useBoardStore } from '../store/use-board';
import { computeDropPosition } from './board-dnd';
import { Column } from './Column';

export function Board({
  filters,
  onOpenTask,
  onCreateInColumn,
}: {
  filters: Filters;
  onOpenTask(id: string): void;
  onCreateInColumn(status: TaskStatus): void;
}) {
  const store = useBoardStore();
  const board = useBoard();
  const filtering = isFiltering(filters);

  const visible = useMemo(() => {
    const result = {} as Record<TaskStatus, Task[]>;
    for (const status of TASK_STATUSES) result[status] = board.columns[status].filter((t) => matchesFilters(t, filters));
    return result;
  }, [board.columns, filters]);

  function handleDragEnd(result: DropResult) {
    try {
      const { destination, source, draggableId } = result;
      if (!destination) return;
      if (destination.droppableId === source.droppableId && destination.index === source.index) return;
      const status = destination.droppableId as TaskStatus;
      const position = computeDropPosition({
        columnTasks: board.columns[status],
        visibleIds: visible[status].map((task) => task.id),
        draggedId: draggableId,
        destinationIndex: destination.index,
      });
      store.moveTask(draggableId, status, position);
    } finally {
      // Register the move first, then release the events that arrived during the drag on top of it.
      store.endDrag();
    }
  }

  return (
    <DragDropContext onDragStart={() => store.beginDrag()} onDragEnd={handleDragEnd}>
      <div className="grid snap-x snap-mandatory auto-cols-[minmax(17rem,1fr)] grid-flow-col gap-3 overflow-x-auto px-4 pb-10 sm:px-6 lg:snap-none lg:grid-flow-row lg:grid-cols-4">
        {COLUMNS.map((column) => (
          <div key={column.id} className="snap-start">
            <Column
              id={column.id}
              title={column.title}
              tasks={visible[column.id]}
              total={board.columns[column.id].length}
              filtering={filtering}
              query={filters.q}
              pendingTaskIds={board.pendingTaskIds}
              remoteChanges={board.remoteChanges}
              onOpenTask={onOpenTask}
              onCreate={() => onCreateInColumn(column.id)}
            />
          </div>
        ))}
      </div>
    </DragDropContext>
  );
}
