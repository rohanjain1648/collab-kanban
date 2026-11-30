/** Identifies this page load (one browser tab) to the server; own changes echoed back as events carry it. */
export const clientId: string = crypto.randomUUID();

const NAME_KEY = 'kanban.displayName';
const MAX_NAME_LENGTH = 40;
const ADJECTIVES = ['Brisk', 'Calm', 'Clever', 'Curious', 'Eager', 'Gentle', 'Jolly', 'Lucky', 'Nimble', 'Quiet', 'Swift', 'Witty'];
const ANIMALS = ['Otter', 'Falcon', 'Panda', 'Fox', 'Heron', 'Lynx', 'Koala', 'Tiger', 'Yak', 'Gecko', 'Ibis', 'Marten'];

/** Used only when localStorage is unavailable (private mode, blocked storage). */
let fallbackName: string | null = null;

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)] as T;
}

function randomName(): string {
  return `${pick(ADJECTIVES)} ${pick(ANIMALS)}`;
}

/** The name shown to collaborators next to this browser's changes. Random on first visit, then remembered. */
export function getDisplayName(): string {
  try {
    const stored = localStorage.getItem(NAME_KEY);
    if (stored) return stored;
    const name = randomName();
    localStorage.setItem(NAME_KEY, name);
    return name;
  } catch {
    fallbackName ??= randomName();
    return fallbackName;
  }
}

export function setDisplayName(name: string): void {
  const cleaned = name.trim().slice(0, MAX_NAME_LENGTH);
  if (!cleaned) return;
  try {
    localStorage.setItem(NAME_KEY, cleaned);
  } catch {
    fallbackName = cleaned;
  }
}
