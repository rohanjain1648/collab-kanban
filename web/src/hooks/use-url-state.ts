import { useCallback, useEffect, useRef, useState } from 'react';
import { parseFilters, writeFilters, type Filters } from '../lib/filters';

const FILTER_DEBOUNCE_MS = 250;

/** A filter write waiting for its debounce; flushed before any other history change. */
let pendingFilterWrite: (() => void) | null = null;

function urlWith(search: string): string {
  return `${window.location.pathname}${search}${window.location.hash}`;
}

/**
 * Search text and filters, mirrored into the URL (?q=&priority=&assignee=).
 * State changes immediately; the URL is rewritten with replaceState once typing pauses, so
 * history is not flooded and browsers do not throttle the calls. Back/forward restore it.
 */
export function useFilters(): [Filters, (next: Filters) => void] {
  const [filters, setFiltersState] = useState<Filters>(() => parseFilters(window.location.search));
  const latest = useRef(filters);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pendingFilterWrite = null;
    const next = writeFilters(window.location.search, latest.current);
    if (next !== window.location.search) window.history.replaceState(window.history.state, '', urlWith(next));
  }, []);

  const setFilters = useCallback(
    (next: Filters) => {
      latest.current = next;
      setFiltersState(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, FILTER_DEBOUNCE_MS);
      pendingFilterWrite = flush;
    },
    [flush],
  );

  useEffect(() => {
    const onPopState = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pendingFilterWrite = null;
      const parsed = parseFilters(window.location.search);
      latest.current = parsed;
      setFiltersState(parsed);
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (timer.current) flush();
    };
  }, [flush]);

  return [filters, setFilters];
}

function readTaskParam(): string | null {
  return new URLSearchParams(window.location.search).get('task');
}

/**
 * The open task (?task=<id>). Opening pushes a history entry, so the browser's Back button closes
 * the drawer; closing a drawer we opened goes back, and closing a deep-linked one just drops the param.
 */
export function useOpenTaskId(): [string | null, (id: string | null) => void] {
  const [taskId, setTaskId] = useState<string | null>(readTaskParam);

  useEffect(() => {
    const onPopState = () => setTaskId(readTaskParam());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const setOpenTask = useCallback((id: string | null) => {
    pendingFilterWrite?.();
    const params = new URLSearchParams(window.location.search);
    if (id) {
      if (params.get('task') === id) return;
      params.set('task', id);
      window.history.pushState({ task: id }, '', urlWith(`?${params.toString()}`));
    } else if ((window.history.state as { task?: string } | null)?.task) {
      window.history.back();
    } else {
      params.delete('task');
      const query = params.toString();
      window.history.replaceState(null, '', urlWith(query ? `?${query}` : ''));
    }
    setTaskId(id);
  }, []);

  return [taskId, setOpenTask];
}
