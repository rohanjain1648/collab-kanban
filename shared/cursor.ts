/**
 * Event-stream cursor: "<epoch>.<eventId>".
 * The epoch is a random id per database, so a cursor from a reset database is recognisably foreign.
 */
const CURSOR_PATTERN = /^([A-Za-z0-9-]+)\.(0|[1-9]\d*)$/;

export function formatCursor(epoch: string, eventId: number): string {
  return `${epoch}.${eventId}`;
}

export function parseCursor(raw: string | null | undefined): { epoch: string; eventId: number } | null {
  if (!raw) return null;
  const match = CURSOR_PATTERN.exec(raw);
  if (!match) return null;
  const eventId = Number(match[2]);
  if (!Number.isSafeInteger(eventId)) return null;
  return { epoch: match[1] as string, eventId };
}
