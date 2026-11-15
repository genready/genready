/**
 * Did the headless render show the page, or something in its place?
 *
 * The JavaScript gap asks how much of the rendered page is missing from the
 * raw HTML. That only means something when the render is the page. A page
 * whose script crashes in our browser shows an error screen ("Application
 * error: a client-side exception has occurred"), and a challenge or a consent
 * wall replaces the page the same way. Those few words are not in the raw
 * HTML, so they read as a gap near 100% and capped the score at 15 on pages
 * that serve all of their text to crawlers.
 *
 * The tell is size. A render keeps the text the server sent and may add to
 * it: in 18 rendered scans the rendered markup had between 99% and 123% of
 * the raw HTML's words. The broken renders had under 2%.
 */

/** A render with less than this share of the raw HTML's words did not show the page. */
export const RENDER_MIN_SHARE_OF_STATIC_WORDS = 0.5;

/** Prefix of the render error stored on the report when the render did not show the page. */
export const RENDER_INCOMPLETE = 'RENDER_INCOMPLETE';

/** Words in a page's markup, without script and style: the count the worker uses for the raw HTML. */
export function rawWordCount(html: string): number {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word.length > 1).length;
}

/** Both counts are of markup text (see rawWordCount), so hidden text weighs the same on each side. */
export function renderShowedThePage(
  rawStaticWordCount: number,
  rawRenderedWordCount: number,
): boolean {
  return rawRenderedWordCount >= rawStaticWordCount * RENDER_MIN_SHARE_OF_STATIC_WORDS;
}
