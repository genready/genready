/** Space for the sticky header, the same offset the article ToC uses. */
const HEADER_OFFSET_PX = 80;

/**
 * Scroll to the element named by a URL hash. An in-app link to
 * `/help/<slug>#<id>` never jumps by itself: pushState does not scroll to a
 * hash, and the article renders after the route change. Returns whether it
 * scrolled. Call it from an effect, never during render (SSR has no window).
 */
export function scrollToHash(hash: string): boolean {
  let id: string;
  try {
    id = decodeURIComponent(hash.replace(/^#/, ''));
  } catch {
    return false;
  }
  if (!id) return false;
  const el = document.getElementById(id);
  if (!el) return false;
  const top = el.getBoundingClientRect().top + window.scrollY - HEADER_OFFSET_PX;
  window.scrollTo({ top });
  return true;
}
