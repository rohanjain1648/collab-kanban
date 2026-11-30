import { PRIORITIES, type Priority } from '@shared/constants';
import type { Task } from '@shared/types';

/** Search text plus priority and assignee filters. An empty string in `assignees` means "Unassigned". */
export interface Filters {
  q: string;
  priorities: Priority[];
  assignees: string[];
}

export const EMPTY_FILTERS: Filters = { q: '', priorities: [], assignees: [] };

function isPriority(value: string): value is Priority {
  return (PRIORITIES as readonly string[]).includes(value);
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export function parseFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  return {
    q: (params.get('q') ?? '').trim(),
    priorities: unique(params.getAll('priority').filter(isPriority)),
    assignees: unique(params.getAll('assignee').map((name) => name.trim())),
  };
}

/** Returns `search` with the filter params replaced by `filters` (other params, such as task, are kept). */
export function writeFilters(search: string, filters: Filters): string {
  const params = new URLSearchParams(search);
  params.delete('q');
  params.delete('priority');
  params.delete('assignee');
  const q = filters.q.trim();
  if (q) params.set('q', q);
  for (const priority of filters.priorities) params.append('priority', priority);
  for (const assignee of filters.assignees) params.append('assignee', assignee);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Search matches title text literally (no regex), case-insensitively. Types combine with AND, values with OR. */
export function matchesFilters(task: Task, filters: Filters): boolean {
  const q = filters.q.trim().toLowerCase();
  if (q && !task.title.toLowerCase().includes(q)) return false;
  if (filters.priorities.length > 0 && !filters.priorities.includes(task.priority)) return false;
  if (filters.assignees.length > 0 && !filters.assignees.includes(task.assignee.trim())) return false;
  return true;
}

export function isFiltering(filters: Filters): boolean {
  return filters.q.trim() !== '' || filters.priorities.length > 0 || filters.assignees.length > 0;
}
