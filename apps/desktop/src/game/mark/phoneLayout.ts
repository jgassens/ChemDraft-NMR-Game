export const LANDSCAPE_PHONE_MAX_WIDTH = 950;
export const LANDSCAPE_PHONE_MAX_HEIGHT = 500;
export const UPRIGHT_PHONE_MAX_WIDTH = 600;
export const UPRIGHT_PHONE_SPECTRUM_HEIGHT = 210;
export const DESKTOP_DRAW_TOOLBAR_RIGHT = 538;
export const DESKTOP_DRAW_TOOLBAR_OWN_LINE_MAX_WIDTH = 1233;

export const LANDSCAPE_PHONE_MEDIA_QUERY = `(orientation: landscape) and (max-height: ${LANDSCAPE_PHONE_MAX_HEIGHT}px) and (max-width: ${LANDSCAPE_PHONE_MAX_WIDTH}px)`;
export const UPRIGHT_PHONE_MEDIA_QUERY = `(orientation: portrait) and (max-width: ${UPRIGHT_PHONE_MAX_WIDTH}px)`;

export const isLandscapePhoneSize = (width: number, height: number) =>
  width > height && width <= LANDSCAPE_PHONE_MAX_WIDTH && height <= LANDSCAPE_PHONE_MAX_HEIGHT;

export const isUprightPhoneSize = (width: number, height: number) =>
  height >= width && width <= UPRIGHT_PHONE_MAX_WIDTH;

export const isPhoneSize = (width: number, height: number) =>
  isLandscapePhoneSize(width, height) || isUprightPhoneSize(width, height);

export const hasCoarsePrimaryPointer = (win: Pick<Window, "matchMedia">): boolean => {
  try { return win.matchMedia?.("(pointer: coarse)").matches ?? false; } catch { return false; }
};

export const drawToolbarOwnLine = (width: number, height: number) =>
  width >= 600 && width <= DESKTOP_DRAW_TOOLBAR_OWN_LINE_MAX_WIDTH && !isPhoneSize(width, height);
