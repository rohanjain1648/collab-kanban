import { positionBetween } from '@shared/position';
import type { Task } from '@shared/types';

/**
 * Fractional position for a card dropped at `destinationIndex` of the rendered (possibly filtered)
 * list. Only the visible neighbours matter: the new position falls between them in the full order,
 * so a move rewrites a single task no matter how many tasks the filters hide.
 */
export function computeDropPosition(args: {
  /** The destination column, sorted; may include the dragged task. */
  columnTasks: Task[];
  /** Ids in the destination's rendered order. */
  visibleIds: string[];
  draggedId: string;
  destinationIndex: number;
}): number {
  const byId = new Map(args.columnTasks.map((task) => [task.id, task]));
  const neighbours = args.visibleIds
    .filter((id) => id !== args.draggedId)
    .map((id) => byId.get(id))
    .filter((task): task is Task => task !== undefined);

  if (neighbours.length === 0) {
    // Nothing visible to sit between (empty or fully filtered column): go after everything in it.
    const others = args.columnTasks.filter((task) => task.id !== args.draggedId);
    if (others.length === 0) return positionBetween(undefined, undefined);
    return positionBetween(Math.max(...others.map((task) => task.position)), undefined);
  }

  const index = Math.min(Math.max(args.destinationIndex, 0), neighbours.length);
  return positionBetween(neighbours[index - 1]?.position, neighbours[index]?.position);
}
