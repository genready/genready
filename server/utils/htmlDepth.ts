import * as cheerio from 'cheerio';

/**
 * Deepest element nesting we parse. The HTML parser behind cheerio.load and
 * JSDOM (parse5) costs about depth x tags: 20,000 nested divs took 1.7 s on
 * the shared event loop, and a 5 MB page allows about a million. Real pages
 * nest fewer than 100 levels (security audit run-3 follow-up).
 */
export const MAX_HTML_DEPTH = 1000;

const VOID = new Set(
  'area base basefont bgsound br col embed frame hr image img input keygen link meta param source track wbr'.split(
    ' ',
  ),
);
/** The parser closes these itself when a sibling starts, so they do not stack up. */
const IMPLIED_END = new Set(
  'p li dt dd option optgroup tr td th thead tbody tfoot caption colgroup rb rt rp rtc html head body'.split(
    ' ',
  ),
);
/** Their content is text to the parser (outside svg and math). */
const RAW_TEXT = new Set('script style textarea title xmp iframe noembed noframes'.split(' '));
/** An end tag of another name does not close past these. */
const SPECIAL = new Set(
  (
    'address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd ' +
    'details dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header ' +
    'hgroup hr html iframe img input keygen li link listing main marquee menu meta nav noembed noframes noscript ' +
    'object ol p param plaintext pre script search section select source style summary table tbody td template ' +
    'textarea tfoot th thead title tr track ul wbr xmp mi mo mn ms mtext annotation-xml foreignobject desc'
  ).split(' '),
);
/** An end tag of a special element does not close past these. */
const SCOPE = new Set(
  'applet caption html table td th marquee object template mi mo mn ms mtext annotation-xml foreignobject desc'.split(
    ' ',
  ),
);
/** In svg or math these leave foreign content, so their "/>" does not self-close. */
const BREAKOUT = new Set(
  (
    'b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta ' +
    'nobr ol p pre ruby s small span strong strike sub sup table tt u ul var font'
  ).split(' '),
);

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
const isAlpha = (c: number) => (c | 32) >= 97 && (c | 32) <= 122;

/** End of the tag whose name ends at p, as the tokenizer reads attributes. */
function readTag(html: string, p: number): { end: number; selfClosing: boolean } | null {
  const n = html.length;
  for (;;) {
    while (p < n && isSpace(html.charCodeAt(p))) p++;
    if (p >= n) return null;
    const c = html.charCodeAt(p);
    if (c === 62 /* > */) return { end: p, selfClosing: false };
    if (c === 47 /* / */) {
      if (html.charCodeAt(p + 1) === 62) return { end: p + 1, selfClosing: true };
      p++;
      continue;
    }
    p++; // first character of an attribute name, '=' included
    while (p < n) {
      const d = html.charCodeAt(p);
      if (isSpace(d) || d === 47 || d === 62 || d === 61) break;
      p++;
    }
    while (p < n && isSpace(html.charCodeAt(p))) p++;
    if (html.charCodeAt(p) !== 61 /* = */) continue;
    p++;
    while (p < n && isSpace(html.charCodeAt(p))) p++;
    const q = html.charCodeAt(p);
    if (q === 34 || q === 39) {
      const close = html.indexOf(html[p], p + 1);
      if (close === -1) return null;
      p = close + 1;
    } else {
      // Unquoted: a '/' here is part of the value, not a self-closing mark.
      while (p < n && !isSpace(html.charCodeAt(p)) && html.charCodeAt(p) !== 62) p++;
    }
  }
}

/**
 * Index of the start tag that takes element nesting past maxDepth, or -1.
 * One linear pass that follows the tokenizer and the parser's end-tag rules
 * closely enough never to count fewer levels than the parser builds: a stray
 * end tag, an end tag that cannot close past a div, "<div/>" and quoted '>'
 * all count as the parser treats them. It may count more on badly nested
 * markup, which is safe. Known gap: formatting elements the parser re-opens
 * after misnesting (the adoption agency) are not modeled.
 */
export function deepNestingIndex(html: string, maxDepth = MAX_HTML_DEPTH): number {
  const stack: string[] = [];
  const positions = new Map<string, number[]>();
  const specials: number[] = [];
  const scopes: number[] = [];
  let foreign = 0;
  // Next comment terminators, cached so many comments stay linear.
  const nextAt: Record<string, number> = {};
  const find = (pat: string, from: number): number => {
    const cached = nextAt[pat];
    if (cached === undefined || (cached !== -1 && cached < from))
      nextAt[pat] = html.indexOf(pat, from);
    return nextAt[pat];
  };
  const popTo = (j: number) => {
    while (stack.length > j) {
      const name = stack.pop()!;
      positions.get(name)!.pop();
      if (specials.at(-1) === stack.length) specials.pop();
      if (scopes.at(-1) === stack.length) scopes.pop();
      if (name === 'svg' || name === 'math') foreign--;
    }
  };

  let i = 0;
  while ((i = html.indexOf('<', i)) !== -1) {
    const c = html.charCodeAt(i + 1);
    if (c === 33 /* ! */ && html.startsWith('<!--', i)) {
      // From i + 2, so "<!-->" and "<!--->" end at once, as in the parser.
      const a = find('-->', i + 2);
      const b = find('--!>', i + 2);
      if (a === -1 && b === -1) return -1; // the rest is a comment
      i = a === -1 ? b + 4 : b === -1 || a < b ? a + 3 : b + 4;
      continue;
    }
    const isEnd = c === 47; /* / */
    const nameStart = isEnd ? i + 2 : i + 1;
    if (c === 33 || c === 63 || (isEnd && !isAlpha(html.charCodeAt(nameStart)))) {
      const gt = html.indexOf('>', i + 2); // <!doctype>, <?...>, </ 1>: bogus comments
      if (gt === -1) return -1;
      i = gt + 1;
      continue;
    }
    if (!isAlpha(html.charCodeAt(nameStart))) {
      i++; // a '<' in text
      continue;
    }
    let p = nameStart;
    while (p < html.length) {
      const d = html.charCodeAt(p);
      if (isSpace(d) || d === 47 || d === 62) break;
      p++;
    }
    const name = html.slice(nameStart, p).toLowerCase();
    const tag = readTag(html, p);
    if (!tag) return -1; // the parser drops a tag cut off by the end of the file
    const start = i;
    i = tag.end + 1;

    if (isEnd) {
      const pos = positions.get(name)?.at(-1);
      if (pos === undefined) continue;
      const blockers = SPECIAL.has(name) ? scopes : specials;
      if ((blockers.at(-1) ?? -1) > pos) continue;
      popTo(pos);
      continue;
    }

    if (VOID.has(name) || IMPLIED_END.has(name)) continue;
    if (foreign > 0 && tag.selfClosing && !BREAKOUT.has(name)) continue;
    if (foreign === 0 && RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}[\\s/>]`, 'gi');
      close.lastIndex = i;
      const m = close.exec(html);
      if (!m) return -1; // the rest is text
      i = m.index; // the end tag is read next, and ignored
      continue;
    }
    if (name === 'plaintext') return -1;

    const at = stack.length;
    stack.push(name);
    if (!positions.has(name)) positions.set(name, []);
    positions.get(name)!.push(at);
    if (SPECIAL.has(name)) specials.push(at);
    if (SCOPE.has(name)) scopes.push(at);
    if (name === 'svg' || name === 'math') foreign++;
    if (stack.length > maxDepth) return start;
  }
  return -1;
}

/** The page up to the tag that nests too deep, or the whole page. */
export function cutDeepHtml(html: string): string {
  const cut = deepNestingIndex(html);
  return cut === -1 ? html : html.slice(0, cut);
}

/** cheerio.load for scanned pages: a page that nests too deep is parsed up to the cut. */
export function loadHtml(...args: Parameters<typeof cheerio.load>): cheerio.CheerioAPI {
  const [content, ...rest] = args;
  return cheerio.load(typeof content === 'string' ? cutDeepHtml(content) : content, ...rest);
}
