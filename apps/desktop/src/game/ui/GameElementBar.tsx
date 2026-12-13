import { useLayoutEffect, type CSSProperties } from "react";
import { markEditorBridge } from "../mark/editorBridge";

/**
 * The element row on the game's tool card, in the order of the teacher's prototype. Colours are
 * CPK-style, darkened where needed so the symbol stays legible as text on the white card.
 */
export const GAME_ELEMENTS = [
  { symbol: "C", name: "Carbon", color: "#334155" },
  { symbol: "O", name: "Oxygen", color: "#dc2626" },
  { symbol: "N", name: "Nitrogen", color: "#2563eb" },
  { symbol: "Cl", name: "Chlorine", color: "#15803d" },
  { symbol: "Br", name: "Bromine", color: "#92400e" },
  { symbol: "F", name: "Fluorine", color: "#0f766e" },
  { symbol: "S", name: "Sulfur", color: "#b45309" },
  { symbol: "H", name: "Hydrogen", color: "#64748b" }
] as const;

export type GameElement = typeof GAME_ELEMENTS[number]["symbol"];

export function gameElementName(symbol: GameElement): string {
  return GAME_ELEMENTS.find(element => element.symbol === symbol)?.name ?? symbol;
}

/**
 * Element buttons and Clear, shown under ChemDraft's tools on the game's tool card. No element is
 * armed by default. Choosing one arms it (choosing it again disarms it); MainWindow applies an armed
 * element to an atom the user clicks. On NMR Match's page the card is hidden and Mark's toolbar uses
 * the same actions through markEditorBridge.
 */
export function GameElementBar({ element, onElement, onClear, canClear }: {
  element: GameElement | null;
  onElement: (element: GameElement) => void;
  onClear: () => void;
  canClear: boolean;
}) {
  // On NMR Match's page Mark's toolbar drives these same actions (chemdraftSurface.tsx).
  useLayoutEffect(() => {
    if (markEditorBridge.hosted) markEditorBridge.publishElementBar({ element, onElement, onClear, canClear });
  }, [element, onElement, onClear, canClear]);
  useLayoutEffect(() => () => {
    if (markEditorBridge.hosted) markEditorBridge.publishElementBar(undefined);
  }, []);
  return <div className="sm-element-bar">
    <div className="sm-elements" role="group" aria-label="Atom element">
      {GAME_ELEMENTS.map(({ symbol, name, color }) => (
        <button key={symbol} type="button" className="sm-element" data-element={symbol}
          style={{ "--sm-element": color } as CSSProperties}
          aria-pressed={element === symbol} aria-label={`${name} (${symbol})`}
          title={element === symbol ? `Click atoms to make them ${name.toLowerCase()} (Esc to stop)` : `${name} (${symbol})`}
          onClick={() => onElement(symbol)}>
          {symbol}
        </button>
      ))}
    </div>
    <button type="button" className="sm-clear" title="Clear the drawing" aria-label="Clear the drawing"
      disabled={!canClear} onClick={onClear}>
      Clear
    </button>
  </div>;
}
