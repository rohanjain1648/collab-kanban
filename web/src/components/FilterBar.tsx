import { PRIORITIES, type Priority } from '@shared/constants';
import { Search, X } from 'lucide-react';
import type { RefObject } from 'react';
import { EMPTY_FILTERS, isFiltering, type Filters } from '../lib/filters';
import { AssigneeFilter } from './AssigneeFilter';
import { PRIORITY_COLOR, PRIORITY_LABEL } from './PriorityBadge';

export function FilterBar({
  filters,
  onChange,
  assignees,
  searchRef,
}: {
  filters: Filters;
  onChange(next: Filters): void;
  assignees: string[];
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const togglePriority = (priority: Priority) =>
    onChange({
      ...filters,
      priorities: filters.priorities.includes(priority)
        ? filters.priorities.filter((p) => p !== priority)
        : [...filters.priorities, priority],
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-72">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <input
          ref={searchRef}
          type="search"
          aria-label="Search titles"
          placeholder="Search titles"
          value={filters.q}
          onChange={(event) => onChange({ ...filters, q: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filters.q) onChange({ ...filters, q: '' });
          }}
          className="h-9 w-full rounded-md border border-line bg-surface pr-9 pl-9 text-sm text-ink placeholder:text-muted/80 transition-colors hover:border-ink-soft/40 focus:border-cobalt focus:outline-none focus:ring-2 focus:ring-cobalt/20 [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-line px-1.5 text-[11px] leading-4 text-muted sm:block"
        >
          /
        </kbd>
      </div>

      <div role="group" aria-label="Priority" className="flex gap-1">
        {PRIORITIES.map((priority) => {
          const pressed = filters.priorities.includes(priority);
          return (
            <button
              key={priority}
              type="button"
              aria-pressed={pressed}
              onClick={() => togglePriority(priority)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors ${
                pressed
                  ? 'border-ink bg-ink text-white'
                  : 'border-line bg-surface text-ink-soft hover:border-ink-soft/40 hover:text-ink'
              }`}
            >
              <span aria-hidden className="size-2 rounded-[2px]" style={{ background: PRIORITY_COLOR[priority] }} />
              {PRIORITY_LABEL[priority]}
            </button>
          );
        })}
      </div>

      <AssigneeFilter
        assignees={assignees}
        selected={filters.assignees}
        onChange={(next) => onChange({ ...filters, assignees: next })}
      />

      {isFiltering(filters) && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_FILTERS)}
          className="inline-flex h-9 items-center gap-1 rounded-md px-2.5 text-sm font-medium text-ink-soft transition-colors hover:bg-surface hover:text-ink"
        >
          <X aria-hidden className="size-4" />
          Clear filters
        </button>
      )}
    </div>
  );
}
