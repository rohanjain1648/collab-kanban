import type { ConnectionStatus } from '../store/board-store';

const STATES: Record<ConnectionStatus, { label: string; dot: string; hint: string }> = {
  connecting: { label: 'Connecting…', dot: 'bg-muted', hint: 'Connecting to live updates.' },
  live: { label: 'Live', dot: 'bg-low', hint: "Other people's changes appear here as they happen." },
  reconnecting: {
    label: 'Reconnecting…',
    dot: 'bg-medium',
    hint: 'Live updates paused. Anything missed is replayed when the connection is back.',
  },
  offline: {
    label: 'Offline',
    dot: 'bg-high',
    hint: "No live updates right now. Other people's changes will appear once the connection is back.",
  },
};

export function ConnectionBadge({ status }: { status: ConnectionStatus }) {
  const state = STATES[status];
  return (
    <span
      title={state.hint}
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full bg-surface/80 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-ink-soft"
    >
      <span aria-hidden className={`size-2 rounded-full ${state.dot}`} />
      {state.label}
    </span>
  );
}
