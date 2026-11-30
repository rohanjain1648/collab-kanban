import * as Popover from '@radix-ui/react-popover';
import { Settings2 } from 'lucide-react';
import { useId, useState, useSyncExternalStore } from 'react';
import { getChaosSettings, setChaosSettings, subscribeChaos, type ChaosSettings } from '../lib/chaos';
import { getDisplayName, setDisplayName } from '../lib/identity';

const FAILURE_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: 'Server default', value: null },
  { label: 'Off', value: 0 },
  { label: '30%', value: 0.3 },
  { label: 'Always fail', value: 1 },
];

const LATENCY_OPTIONS: Array<{ label: string; value: number }> = [
  { label: 'None', value: 0 },
  { label: '0.5 s', value: 500 },
  { label: '2 s', value: 2000 },
];

function OptionRow<T>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: Array<{ label: string; value: T }>;
  value: T;
  onChange(value: T): void;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-soft">{legend}</legend>
      <div className="flex flex-wrap gap-1 rounded-lg bg-paper p-1">
        {options.map((option) => (
          <label key={option.label} className="flex-1">
            <input
              type="radio"
              name={name}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              className="peer sr-only"
            />
            <span className="block cursor-pointer rounded-md px-2 py-1.5 text-center text-[13px] font-medium whitespace-nowrap text-muted transition-colors peer-checked:bg-surface peer-checked:text-ink peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-cobalt hover:text-ink">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Display name plus the demo controls for simulated API failures and latency. */
export function SettingsMenu() {
  const chaos = useSyncExternalStore(subscribeChaos, getChaosSettings, getChaosSettings);
  const [name, setName] = useState(getDisplayName);
  const nameId = useId();
  const chaosActive = chaos.failureRate !== null || chaos.latencyMs > 0;

  const update = (next: Partial<ChaosSettings>) => setChaosSettings({ ...chaos, ...next });
  const saveName = () => {
    setDisplayName(name);
    setName(getDisplayName());
  };

  return (
    <Popover.Root onOpenChange={(open) => open && setName(getDisplayName())}>
      <Popover.Trigger
        aria-label="Settings"
        className="relative grid size-9 place-items-center rounded-md text-ink-soft transition-colors hover:bg-surface hover:text-ink"
      >
        <Settings2 aria-hidden className="size-[18px]" />
        {chaosActive && <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-medium" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-30 w-[20rem] rounded-lg border border-line bg-surface p-4 shadow-xl shadow-ink/10 outline-none"
        >
          <label htmlFor={nameId} className="mb-1.5 block text-[13px] font-semibold text-ink-soft">
            Your name
          </label>
          <input
            id={nameId}
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
            onBlur={saveName}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveName();
            }}
            className="w-full rounded-md border border-line px-3 py-1.5 text-sm focus:border-cobalt focus:outline-none focus:ring-2 focus:ring-cobalt/20"
          />
          <p className="mt-1 text-xs text-muted">Shown to others next to your changes.</p>

          <OptionRow
            legend="Simulated failures"
            name="chaos-failure"
            options={FAILURE_OPTIONS}
            value={chaos.failureRate}
            onChange={(failureRate) => update({ failureRate })}
          />
          <OptionRow
            legend="Extra delay"
            name="chaos-latency"
            options={LATENCY_OPTIONS}
            value={chaos.latencyMs}
            onChange={(latencyMs) => update({ latencyMs })}
          />
          <p className="mt-3 text-xs leading-relaxed text-muted">
            The API fails some requests on purpose. A failed change is undone on screen and reported, so you can
            watch the rollback. These settings apply to this browser only.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
