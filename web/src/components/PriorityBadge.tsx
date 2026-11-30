import type { Priority } from '@shared/constants';

export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** The band colour on a card and the swatch beside the priority name. */
export const PRIORITY_COLOR: Record<Priority, string> = {
  low: 'var(--color-low)',
  medium: 'var(--color-medium)',
  high: 'var(--color-high)',
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
      <span aria-hidden className="size-2 rounded-[2px]" style={{ background: PRIORITY_COLOR[priority] }} />
      {PRIORITY_LABEL[priority]}
    </span>
  );
}
