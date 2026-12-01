import { Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ConnectionStatus } from '../store/board-store';
import type { Presence } from '@shared/types';
import { ConnectionBadge } from './ConnectionBadge';
import { OnlineAvatars } from './OnlineAvatars';
import { SettingsMenu } from './SettingsMenu';

function Logo() {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className="size-7 shrink-0">
      <rect width="32" height="32" rx="8" fill="var(--color-ink)" />
      <rect x="7" y="8" width="5" height="16" rx="1.5" fill="var(--color-medium)" />
      <rect x="13.5" y="8" width="5" height="11" rx="1.5" fill="#f9fafb" />
      <rect x="20" y="8" width="5" height="7" rx="1.5" fill="#f9fafb" />
    </svg>
  );
}

export function Header({
  connection,
  online,
  selfId,
  onNewTask,
  filterBar,
}: {
  connection: ConnectionStatus;
  online: readonly Presence[];
  selfId: string;
  onNewTask(): void;
  filterBar: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-line/70 bg-paper/90 backdrop-blur-sm">
      <div className="flex items-center gap-3 px-4 pt-3.5 sm:px-6">
        <Logo />
        <h1 className="text-[20px] leading-none font-bold tracking-tight whitespace-nowrap font-stretch-condensed sm:text-[23px]">
          Collab Kanban
        </h1>
        <ConnectionBadge status={connection} />
        <div className="ml-auto flex items-center gap-1.5">
          <OnlineAvatars online={online} selfId={selfId} />
          <SettingsMenu />
          <button
            type="button"
            onClick={onNewTask}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-ink px-2.5 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-ink-soft sm:px-3.5"
          >
            <Plus aria-hidden className="size-4" strokeWidth={2.5} />
            <span className="sr-only sm:not-sr-only">New task</span>
          </button>
        </div>
      </div>
      <div className="px-4 py-3 sm:px-6">{filterBar}</div>
    </header>
  );
}
