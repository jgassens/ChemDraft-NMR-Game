/**
 * The window event main.ts dispatches once mountMarkGame has returned, and the Problem Setter's entry
 * (builder/ui/main.ts) once mountBuilder has: one name for both, so either page works with an older or a newer
 * guard file. startGuard.js (a plain script without imports) spells the same name; startGuard.test.ts,
 * startGuard.main.test.ts and builder/ui/main.test.ts hold all sides to this constant.
 */
export const GAME_STARTED_EVENT = "spectrumMatch.started";
