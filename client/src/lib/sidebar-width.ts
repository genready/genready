/** The width of the sidebar on a desktop, in pixels. The person can change it. */
export const SIDEBAR_WIDTH = 288;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 480;
/** The page beside the sidebar keeps this width, down to the sidebar limit of a small window. */
const PAGE_MIN = 720;
const SMALL_WINDOW_MAX = 248;
const STORAGE_KEY = 'genready_sidebar_width';

/** widestSidebar() as CSS, so it also counts when the size of the window changes. */
export const WIDEST_SIDEBAR_CSS = `clamp(${SMALL_WINDOW_MAX}px, 100vw - ${PAGE_MIN}px, ${SIDEBAR_MAX}px)`;

export function widestSidebar(viewport: number): number {
  return Math.max(SMALL_WINDOW_MAX, Math.min(SIDEBAR_MAX, viewport - PAGE_MIN));
}

/** The width that the sidebar gets when the person asks for `wanted`. */
export function sidebarWidth(wanted: number, viewport: number): number {
  return Math.round(Math.min(widestSidebar(viewport), Math.max(SIDEBAR_MIN, wanted)));
}

export function readSidebarWidth(): number {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : SIDEBAR_WIDTH;
  } catch {
    // The storage is blocked.
    return SIDEBAR_WIDTH;
  }
}

export function saveSidebarWidth(width: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Blocked or full: the width counts until the page loads again.
  }
}
