/** Text fields in the drawer keep a local draft while the user edits them. */
export type DraftField = 'title' | 'description' | 'assignee';

export interface FieldDraft {
  /** What the user has typed. */
  value: string;
  /** The server value when they started typing. */
  base: string;
}

export function isDirty(draft: FieldDraft | undefined): draft is FieldDraft {
  return draft !== undefined && draft.value !== draft.base;
}

/** The user has unsaved text, and the server value changed underneath it to something else. */
export function hasConflict(draft: FieldDraft | undefined, current: string): boolean {
  return isDirty(draft) && current !== draft.base && current !== draft.value;
}
