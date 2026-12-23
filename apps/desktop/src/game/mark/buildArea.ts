/**
 * The build area of Fragments mode (a player setting, off by default): the fragment viewport split into a tray
 * ("Fragments", left half) and a build area ("Build area", right half) with a gap between them. The build piece,
 * the cluster that holds the anchor fragment (assembly.ts `buildAnchor`), lies in the build area; every other
 * card lies in the tray. Each title has a strip of its own that no card enters; the build area's strip also holds
 * the line under its title (buildAreaLine).
 *
 * Pure: a view's size in, its zones out (viewport coordinates, CSS pixels), with the texts the page and the
 * canvas show. The zones of the world in the last resort (assembly.ts settle) are those of a view as tall as the
 * world.
 */
import type { Box } from "./assembly";

/** Every zone keeps this far inside the world's edges (assembly.ts WORLD_MARGIN). */
export const BUILD_MARGIN = 4;
/** The space between the tray and the build area's panel. */
export const BUILD_AREA_GAP = 16;
/** The height of the tray's title strip. */
export const TRAY_TITLE_STRIP = 24;
/** The height of the build area's title strip: its title and the line under it. */
export const BUILD_TITLE_STRIP = 40;
/** Room between the panel's outline and the build piece's card. */
export const BUILD_PANEL_PAD = 8;
/** How far the build zone's bottom is above the world's: the world grows by this past the build piece's card. */
export const BUILD_ZONE_BOTTOM_INSET = BUILD_PANEL_PAD + BUILD_MARGIN;

export const TRAY_TITLE = "Fragments";
export const BUILD_AREA_TITLE = "Build area";
/** A join of two open valences that are both in the tray (rule 3). */
export const BUILD_AREA_JOIN_NOTICE = "Join onto the piece in the build area: one of the two open bonds must be on it.";
/** A tray card dropped with its centre in the build area (rule 6). */
export const BUILD_AREA_DROP_HINT = "To add a piece, click a red * on it and one in the build area.";
/** The line under the build area's title until the build piece has a join. */
export const BUILD_AREA_FIRST_STEP = "Click a red * here, then a red * on a fragment.";
/** The line under the title, and the match status, while the build piece already is the answer and nothing has scored it. */
export const BUILD_AREA_CHECK_PROMPT = "Tap this piece to check it.";
/** Why the setting is disabled on a computer with a narrower window. */
export const BUILD_AREA_NARROW_REASON = "Needs a window at least 1200 px wide";
/** The narrowest window, CSS pixels, the build area is offered at. */
export const BUILD_AREA_MIN_WINDOW = 1200;

export interface BuildZones {
  /** Where tray cards lie: the left half, under its title strip. */
  tray: Box;
  /** Where the build piece lies: inside the panel, under its title strip. */
  build: Box;
  trayTitle: Box;
  buildTitle: Box;
  /** The build area's rounded panel (its outline). */
  panel: Box;
}

const box = (minX: number, minY: number, maxX: number, maxY: number): Box =>
  ({ minX, minY, maxX: Math.max(minX, maxX), maxY: Math.max(minY, maxY) });

/** The zones of a view `width` x `height` (a view too small for them gets empty ones, never inverted). */
export function buildZones(view: { width: number; height: number }): BuildZones {
  const { width, height } = view;
  const middle = width / 2;
  const bottom = height - BUILD_MARGIN;
  const trayRight = Math.max(BUILD_MARGIN, middle - BUILD_AREA_GAP / 2);
  const panel = box(Math.min(middle + BUILD_AREA_GAP / 2, width - BUILD_MARGIN), BUILD_MARGIN, width - BUILD_MARGIN, bottom);
  const trayTitle = box(BUILD_MARGIN, BUILD_MARGIN, trayRight, Math.min(bottom, BUILD_MARGIN + TRAY_TITLE_STRIP));
  const buildTitle = box(panel.minX, panel.minY, panel.maxX, Math.min(panel.maxY, panel.minY + BUILD_TITLE_STRIP));
  return {
    tray: box(BUILD_MARGIN, trayTitle.maxY, trayRight, bottom),
    build: box(Math.min(panel.minX + BUILD_PANEL_PAD, panel.maxX), buildTitle.maxY, panel.maxX - BUILD_PANEL_PAD, panel.maxY - BUILD_PANEL_PAD),
    trayTitle,
    buildTitle,
    panel
  };
}

/** Whether a point lies in a box (edges included). */
export function pointInBox(point: { x: number; y: number }, area: Box): boolean {
  return point.x >= area.minX && point.x <= area.maxX && point.y >= area.minY && point.y <= area.maxY;
}

/**
 * The line under the build area's title, or null for none: BUILD_AREA_CHECK_PROMPT while the build piece already
 * is the answer and nothing has scored it (`answerWaiting`, which the page knows), else BUILD_AREA_FIRST_STEP
 * until the build piece has a join, while it has an open valence to start from.
 */
export function buildAreaLine(state: { pieceHasJoin: boolean; pieceHasOpenValence: boolean; answerWaiting?: boolean }): string | null {
  if (state.answerWaiting) return BUILD_AREA_CHECK_PROMPT;
  return !state.pieceHasJoin && state.pieceHasOpenValence ? BUILD_AREA_FIRST_STEP : null;
}

/** What the page knows of the device and the window. */
export interface BuildAreaHost {
  coarsePointer: boolean;
  /** navigator.platform */
  platform: string;
  /** navigator.maxTouchPoints */
  maxTouchPoints: number;
  /** The window's width, CSS pixels. */
  windowWidth: number;
}

/**
 * Where the setting is offered: on a computer (the primary pointer not coarse, not an iPad, which says it is a Mac
 * with more than one touch point), enabled in a window at least BUILD_AREA_MIN_WINDOW wide and shown disabled, with
 * BUILD_AREA_NARROW_REASON, in a narrower one; on phones and tablets not shown at all. The board is in build mode
 * only while the setting is on and `enabled`.
 */
export function buildAreaOffer(host: BuildAreaHost): { shown: boolean; enabled: boolean; reason: string | null } {
  const iPad = /^Mac/.test(host.platform) && host.maxTouchPoints > 1;
  if (host.coarsePointer || iPad) return { shown: false, enabled: false, reason: null };
  const enabled = host.windowWidth >= BUILD_AREA_MIN_WINDOW;
  return { shown: true, enabled, reason: enabled ? null : BUILD_AREA_NARROW_REASON };
}
