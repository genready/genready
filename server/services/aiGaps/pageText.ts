/** One cited page, fetched once and reduced to its text, for the brief writer (phase 3b). */
import { loadHtml } from '../../utils/htmlDepth';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { GENREADY_BOT_USER_AGENT } from '../../utils/crawlerIdentity';
import { readBoundedBody } from '../../utils/boundedBody';

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 300 * 1024;
const MAX_TEXT_CHARS = 8_000;
const TEXT_TYPES = ['text/html', 'text/plain'];

export interface FetchedPage {
  /** Null when the request failed or was refused. */
  status: number | null;
  /** Null when the page has no readable text. */
  text: string | null;
}

/** Elements that end a line of text: a space goes after each, so "<li>A</li><li>B</li>" reads "A B". */
const BLOCK_SELECTOR =
  'address, article, aside, blockquote, br, dd, div, dl, dt, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, ol, p, pre, section, table, td, th, tr, ul';

const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** The title, the description and the Open Graph title and description of a page. */
function metaTextOf($: ReturnType<typeof loadHtml>): string {
  const parts = [
    $('title').first().text(),
    $('meta[name="description"]').first().attr('content'),
    $('meta[property="og:title"]').first().attr('content'),
    $('meta[property="og:description"]').first().attr('content'),
  ];
  return collapse(parts.filter((part): part is string => typeof part === 'string').join(' '));
}

/** The visible text of an HTML body. The root is the first of main, article, body with text. */
function bodyTextOf($: ReturnType<typeof loadHtml>): string {
  $('script, style, nav').remove();
  $(BLOCK_SELECTOR).after(' ');
  for (const selector of ['main', 'article', 'body']) {
    const text = collapse($(selector).first().text());
    if (text !== '') return text;
  }
  return '';
}

function textOf(body: string, contentType: string, withMeta: boolean): string | null {
  if (contentType.startsWith('text/plain')) {
    const clean = collapse(body);
    return clean === '' ? null : withMeta ? clean : clean.slice(0, MAX_TEXT_CHARS);
  }
  const $ = loadHtml(body);
  const meta = withMeta ? metaTextOf($) : '';
  const text = bodyTextOf($);
  if (!withMeta) return text === '' ? null : text.slice(0, MAX_TEXT_CHARS);
  const all = collapse(`${meta} ${text}`);
  return all === '' ? null : all;
}

/**
 * The status and the start of the text of one page. The fetch has the SSRF guard.
 * Never throws: any error gives a null status, also a body that is not read in 10 s.
 * A status of 400 or more, and a type that is not HTML or plain text, give no text,
 * and the body is not read.
 */
export function fetchPage(url: string): Promise<FetchedPage> {
  return fetchText(url, false);
}

/**
 * The status and the whole bounded text of one page, with its title, description and
 * Open Graph title and description. For the Prove check, which looks for a brand name
 * anywhere on the page. Never throws.
 */
export function fetchPageForCheck(url: string): Promise<FetchedPage> {
  return fetchText(url, true);
}

async function fetchText(url: string, withMeta: boolean): Promise<FetchedPage> {
  // One deadline for the headers and the body: the timer of fetchWithTimeout stops at the headers.
  const deadline = Date.now() + TIMEOUT_MS;
  try {
    const response = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': GENREADY_BOT_USER_AGENT } },
      TIMEOUT_MS,
    );
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!response.ok || !TEXT_TYPES.some((type) => contentType.startsWith(type))) {
      void response.body?.cancel().catch(() => undefined);
      return { status: response.status, text: null };
    }
    const { body } = await readBoundedBody(response, MAX_BODY_BYTES, deadline);
    return { status: response.status, text: textOf(body, contentType, withMeta) };
  } catch {
    return { status: null, text: null };
  }
}
