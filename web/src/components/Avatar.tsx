import { colorFor, initials } from '../lib/format';

export function Avatar({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.46)), background: colorFor(name) }}
    >
      {initials(name)}
    </span>
  );
}
