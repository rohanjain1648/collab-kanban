import type { Request } from 'express';
import { LIMITS } from '../../../shared/constants.js';
import type { Actor } from '../../../shared/types.js';

const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Who is making the request. Browsers only allow Latin-1 in header values, so the client
 * URI-encodes its display name; anything malformed is dropped rather than stored.
 */
export function actorFromRequest(req: Request): Actor {
  const rawId = req.get('x-client-id');
  const rawName = req.get('x-client-name');
  const name = rawName ? decode(rawName).trim().slice(0, LIMITS.clientName) : '';
  return {
    clientId: rawId && CLIENT_ID_PATTERN.test(rawId) ? rawId : null,
    name: name || null,
  };
}
