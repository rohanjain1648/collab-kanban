export interface HighlightPart {
  text: string;
  match: boolean;
}

/**
 * Splits `text` into matching and non-matching parts for a case-insensitive, literal search.
 * Uses indexOf rather than a RegExp, so characters such as "+", "(" or "*" are plain text.
 */
export function splitHighlight(text: string, query: string): HighlightPart[] {
  const needle = query.trim().toLowerCase();
  const haystack = text.toLowerCase();
  // Lower-casing can change the length of some characters; then offsets would not line up.
  if (!needle || haystack.length !== text.length) return [{ text, match: false }];

  const parts: HighlightPart[] = [];
  let index = 0;
  while (index < text.length) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) {
      parts.push({ text: text.slice(index), match: false });
      break;
    }
    if (found > index) parts.push({ text: text.slice(index, found), match: false });
    parts.push({ text: text.slice(found, found + needle.length), match: true });
    index = found + needle.length;
  }
  return parts;
}
