import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown } from 'lucide-react';
import { Avatar } from './Avatar';

/** Multi-select of assignees; the empty string stands for "Unassigned". */
export function AssigneeFilter({
  assignees,
  selected,
  onChange,
}: {
  assignees: string[];
  selected: string[];
  onChange(next: string[]): void;
}) {
  // Keep selections that no longer match any task (e.g. from a shared URL) so they can be cleared.
  const names = [...new Set([...assignees, ...selected.filter((name) => name !== '')])].sort((a, b) =>
    a.localeCompare(b),
  );
  const options = [{ value: '', label: 'Unassigned' }, ...names.map((name) => ({ value: name, label: name }))];
  const summary =
    selected.length === 0
      ? 'Anyone'
      : selected.length === 1
        ? options.find((option) => option.value === selected[0])?.label ?? 'Unassigned'
        : `${selected.length} people`;

  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);

  return (
    <Popover.Root>
      <Popover.Trigger
        className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm transition-colors ${
          selected.length > 0
            ? 'border-ink bg-ink text-white'
            : 'border-line bg-surface text-ink-soft hover:border-ink-soft/40 hover:text-ink'
        }`}
      >
        <span className="font-medium">Assignee:</span>
        <span className="max-w-[10rem] truncate">{summary}</span>
        <ChevronDown aria-hidden className="size-4 opacity-70" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-30 max-h-[min(22rem,var(--radix-popover-content-available-height))] w-64 overflow-y-auto rounded-lg border border-line bg-surface p-1.5 shadow-xl shadow-ink/10 outline-none"
        >
          <div role="group" aria-label="Filter by assignee">
            {options.map((option) => {
              const checked = selected.includes(option.value);
              return (
                <label
                  key={option.value || '(unassigned)'}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-ink hover:bg-paper has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cobalt"
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(option.value)} className="peer sr-only" />
                  <span
                    aria-hidden
                    className="grid size-4 place-items-center rounded-[4px] border border-line text-white peer-checked:border-ink peer-checked:bg-ink"
                  >
                    {checked && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  {option.value ? (
                    <Avatar name={option.value} size={18} />
                  ) : (
                    <span aria-hidden className="size-[18px] rounded-full border border-dashed border-muted/60" />
                  )}
                  <span className="truncate">{option.label}</span>
                </label>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
