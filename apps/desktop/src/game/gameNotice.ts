/**
 * The game build hides ChemDraft's status row, which narrates every action ("Inserted single bond
 * molecule", tool help, …). Only the messages that report a refused action are worth a student's
 * attention, so those are shown in a compact notice instead.
 *
 * ChemDraft's refusals are plain status strings with no separate channel, so they are recognised by
 * their wording: "Cannot …", "Can't …", "Couldn't …", "No room …", "Nothing to …", "Bond not placed",
 * "Bond order not changed", "… refused …" and "… needs a/an …". A part after "; " counts too, since a
 * drop joins its pictures' and documents' results that way.
 */
const REFUSAL = /(?:^|;\s*)(?:cannot|can't|couldn't|could not|no room|nothing to|bond not placed|bond order not changed)\b|\brefused\b|\bneeds an? /i;

/** How long a refusal stays on screen. */
export const EDITOR_NOTICE_MS = 5000;

export interface EditorNotice {
  /** Increases with every refusal, so the same message twice is shown (and announced) twice. */
  id: number;
  message: string;
}

export function isEditorRefusal(message: string): boolean {
  return REFUSAL.test(message.trim());
}
