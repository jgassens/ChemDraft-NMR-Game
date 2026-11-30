import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { GameController } from "./GameController";

export function useGame(document: ChemDraftDocument, tabId: string, clearDrawing: () => ChemDraftDocument) {
  const clearDrawingRef = useRef(clearDrawing);
  useLayoutEffect(() => { clearDrawingRef.current = clearDrawing; }, [clearDrawing]);
  const [actions] = useState(() => new GameController({ clearDrawing: () => clearDrawingRef.current() }));
  useLayoutEffect(() => {
    let mounted = true;
    // React Strict Mode replays this effect in development before the microtask runs.
    queueMicrotask(() => { if (mounted) actions.connect(); });
    return () => {
      mounted = false;
      actions.disconnect();
    };
  }, [actions]);
  useLayoutEffect(() => { actions.setDocument(document, tabId); }, [actions, document, tabId]);
  const snapshot = useSyncExternalStore(actions.subscribe, actions.getSnapshot);
  return { snapshot, actions };
}
