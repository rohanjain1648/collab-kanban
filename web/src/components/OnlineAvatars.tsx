import type { Presence } from '@shared/types';
import { Avatar } from './Avatar';

const MAX_SHOWN = 5;

/** Overlapping avatars of the people connected right now; this tab is marked "(you)". */
export function OnlineAvatars({ online, selfId }: { online: readonly Presence[]; selfId: string }) {
  if (online.length === 0) return null;
  // Show yourself first, then everyone else in the order they joined.
  const ordered = [...online].sort((a, b) => Number(b.clientId === selfId) - Number(a.clientId === selfId));
  const shown = ordered.slice(0, MAX_SHOWN);
  const hidden = ordered.length - shown.length;
  const label = `${online.length} ${online.length === 1 ? 'person' : 'people'} online`;

  return (
    <div role="group" aria-label={label} className="hidden items-center sm:flex">
      {shown.map((person) => {
        const title = person.clientId === selfId ? `${person.name} (you)` : person.name;
        return (
          <span key={person.clientId} title={title} className="-ml-1.5 rounded-full ring-2 ring-paper first:ml-0">
            <Avatar name={person.name} size={26} />
          </span>
        );
      })}
      {hidden > 0 && (
        <span
          title={ordered
            .slice(MAX_SHOWN)
            .map((p) => p.name)
            .join(', ')}
          className="-ml-1.5 grid size-[26px] place-items-center rounded-full bg-lane text-[11px] font-semibold text-ink-soft ring-2 ring-paper"
        >
          +{hidden}
        </span>
      )}
    </div>
  );
}
