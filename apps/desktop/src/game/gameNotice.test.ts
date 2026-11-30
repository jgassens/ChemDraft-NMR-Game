import { describe, expect, it } from "vitest";
import { isEditorRefusal } from "./gameNotice";

describe("editor refusals shown in the game", () => {
  it.each([
    "Dashed (dative) display needs a single bond",
    "Cannot set wavy bond: stereocenter perception is unavailable",
    "Can't grow a chain from that atom",
    "No room to add a bond here: the atom is crowded",
    "Bond not placed: valence exceeded",
    "Bond order not changed",
    "Nothing to undo",
    "SMILES paste refused: two molecules",
    "Couldn't open butanone.chemdraft: Spectrum Match keeps one drawing, so it opens no documents.",
    "Inserted 1 picture; Couldn't open butanone.chemdraft: Spectrum Match keeps one drawing, so it opens no documents."
  ])("shows %s", message => expect(isEditorRefusal(message)).toBe(true));

  it.each([
    "Blank native document",
    "Inserted single bond molecule",
    "Undid last document change",
    "Single Bond: click canvas or atom; click atom to extend; Esc exits",
    "Selection: click object or canvas; drag moves or selects; choose another tool",
    "Click atoms to make them oxygen",
    "Cleared the drawing",
    ""
  ])("keeps %j in the hidden status row only", message => expect(isEditorRefusal(message)).toBe(false));
});
