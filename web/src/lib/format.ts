/** Two-letter monogram for an avatar. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
}

/** Avatar colours, each with at least 4.5:1 contrast against white initials. */
const AVATAR_COLORS = ['#2f5bff', '#0e7490', '#b4235a', '#7a4ee0', '#c2410c', '#15803d', '#a21caf', '#475569'];

/** A stable colour per person, so the same collaborator always looks the same. */
export function colorFor(name: string): string {
  let hash = 5381;
  for (const char of name.trim().toLowerCase()) hash = ((hash << 5) + hash + char.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
