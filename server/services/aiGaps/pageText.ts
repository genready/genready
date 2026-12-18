/** One cited page, fetched once and reduced to its text, for the brief writer (phase 3b). */
import * as cheerio from 'cheerio';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { GENREADY_BOT_USER_AGENT } from '../../utils/crawlerIdentity';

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

/** Reads the stream up to `MAX_BODY_BYTES`, then stops and releases the connection. */
async function readLimited(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (bytes < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk =
        bytes + value.byteLength > MAX_BODY_BYTES
          ? value.subarray(0, MAX_BODY_BYTES - bytes)
          : value;
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text + decoder.decode();
}

function textOf(body: string, contentType: string): string | null {
  let text: string;
  if (contentType.startsWith('text/plain')) {
    text = body;
  } else {
    const $ = cheerio.load(body);
    $('script, style, nav').remove();
    const root = ['main', 'article', 'body'].map((s) => $(s).first()).find((el) => el.length > 0);
    text = root ? root.text() : '';
  }
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_CHARS);
  return clean === '' ? null : clean;
}

/**
 * The status and the start of the text of one page. The fetch has the SSRF guard.
 * Never throws: any error gives a null status. A status of 400 or more, and a type
 * that is not HTML or plain text, give no text, and the body is not read.
 */
export async function fetchPage(url: string): Promise<FetchedPage> {
  try {
    const response = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': GENREADY_BOT_USER_AGENT } },
      TIMEOUT_MS,
    );
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!response.ok || !TEXT_TYPES.some((type) => contentType.startsWith(type))) {
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status, text: null };
    }
    return { status: response.status, text: textOf(await readLimited(response), contentType) };
  } catch {
    return { status: null, text: null };
  }
}
