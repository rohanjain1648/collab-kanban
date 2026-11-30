import { POSITION_GAP, REBALANCE_EPSILON } from './constants.js';
import type { Task } from './types.js';

/**
 * Fractional position for a task placed between two neighbours.
 * Moving a task therefore rewrites only that task's row.
 */
export function positionBetween(prev: number | undefined, next: number | undefined): number {
  if (prev === undefined && next === undefined) return POSITION_GAP;
  if (prev === undefined) return (next as number) - POSITION_GAP;
  if (next === undefined) return prev + POSITION_GAP;
  return prev + (next - prev) / 2;
}

/** True when two adjacent positions (ascending) are too close to bisect safely again. */
export function needsRebalance(sortedPositions: readonly number[]): boolean {
  for (let i = 1; i < sortedPositions.length; i++) {
    if ((sortedPositions[i] as number) - (sortedPositions[i - 1] as number) < REBALANCE_EPSILON) return true;
  }
  return false;
}

/** Total order used everywhere tasks are listed: position, then id (stable across clients on ties). */
export function compareTasks(a: Pick<Task, 'position' | 'id'>, b: Pick<Task, 'position' | 'id'>): number {
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
