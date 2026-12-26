/** So long after a click on a link, an error can come from leaving the page. */
export const LEAVING_MS = 10_000;

let startedToLeave = -Infinity;

/**
 * Remembers when the browser starts to leave the page. Firefox then stops the
 * scripts that still load, and their import fails as it does after a deploy.
 * The browser also sends this event for a download, where the page stays, so
 * it counts only for LEAVING_MS. Returns a function that stops it.
 */
export function watchLeaving(): () => void {
  const onLeave = () => {
    startedToLeave = Date.now();
  };
  window.addEventListener('beforeunload', onLeave);
  return () => {
    window.removeEventListener('beforeunload', onLeave);
    startedToLeave = -Infinity;
  };
}

export const isLeavingPage = () => Date.now() - startedToLeave < LEAVING_MS;
