/**
 * The websites that scripts/load-check.mjs scans: one small server that plays
 * all of them, in its own container. The name of a site says what kind of page
 * it has, so a line of the log explains itself. Nothing on the pages leads to
 * another site.
 *
 *   node scripts/load-pages.mjs <port>
 */
import http from 'node:http';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

/**
 * Of 100 scans, how many get each kind. `real` follows the sizes and the words of
 * real websites: half have more than 190 KB, 15 more than 512 KB and
 * 3 more than 1 MB, but half have fewer than 320 words. `big` is the hard case.
 */
export const MIXES = {
  real: {
    ...{ small: 4, javascript: 7, normal: 2, light: 10 },
    ...{ medium: 15, typical: 10, jstypical: 12, slowtypical: 8 },
    ...{ long: 7, jslong: 6, guide: 4, heavy: 8, bulky: 4, huge: 3 },
  },
  big: { small: 25, normal: 35, javascript: 25, slow: 8, large: 6, elements: 1 },
};
/** The pages with more than 512 KB. */
export const BIG_KINDS = ['heavy', 'bulky', 'huge', 'large', 'elements'];
const SLOW_KINDS = ['slow', 'slowtypical'];
/** The scan of the app gives up after 15 seconds without an answer. */
export const SLOW_ANSWER_MS = 5000;
const DOMAIN = 'load-check.test';

export const hostOf = (name, kind) => `${name}-${kind}.${DOMAIN}`;
export const kindOf = (host) => /-([a-z]+)\.load-check\.test$/.exec(host)?.[1] ?? null;

/**
 * `count` hosts. The kinds are mixed, so the large pages do not come together.
 * `only`: the names of the kinds to use, for a run that looks for a cause.
 */
export function siteHosts(count, { mix = 'real', only } = {}) {
  const shares = MIXES[mix];
  if (!shares) throw new Error(`There is no mix ${mix}.`);
  const names = only ?? Object.keys(shares);
  const unknown = names.filter((kind) => !(kind in shares));
  if (unknown.length) throw new Error(`The mix ${mix} has no page kind ${unknown.join(', ')}.`);
  const kinds = Object.entries(shares).flatMap(([kind, share]) => Array(share).fill(kind));
  // 37 and 100 have no common divisor, so the steps reach every place once.
  const mixed = kinds.map((_, i) => kinds[(i * 37) % 100]).filter((kind) => names.includes(kind));
  return Array.from({ length: count }, (_, i) => hostOf(`site${i + 1}`, mixed[i % mixed.length]));
}

// ── The text ───────────────────────────────────────────────────────────────

const WORDS = (
  'the a of and to in for with on from that this customers companies report market data team ' +
  'product search engine answer page website people research study year growth price service ' +
  'quality model system design result change support local public online simple useful better ' +
  'shows uses helps gives finds makes explains compares measures keeps needs offers includes'
).split(' ');

/** The same numbers from 0 to 1 in every run. */
function numbersFrom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const list = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join('');

/** Makes the parts of a page. */
function writer(seed) {
  const next = numbersFrom(seed);
  const words = (count) => list(count, (i) => (i ? ' ' : '') + WORDS[(next() * WORDS.length) | 0]);
  const sentence = () => {
    const text = words(8 + ((next() * 12) | 0));
    const fact = next() < 0.15 ? `, up ${1 + ((next() * 90) | 0)}% since 2024` : '';
    return `${text[0].toUpperCase()}${text.slice(1)}${fact}. `;
  };
  const paragraph = () => `<p>${list(4, sentence)}</p>\n`;
  const section = (i, paragraphs = 3) =>
    `<section id="part-${i}"><h2>${words(5)}?</h2>\n${list(paragraphs, paragraph)}` +
    (i % 3 === 0 ? `<ul>${list(5, () => `<li>${words(9)}</li>`)}</ul>\n` : '') +
    (i % 4 === 1 ? `<blockquote>"${sentence()}" said <cite>Ana Brown</cite></blockquote>\n` : '') +
    (i % 5 === 2 ? table(8) : '') +
    '</section>\n';
  const table = (rows) =>
    `<table><tr><th>Name</th><th>2025</th><th>2026</th></tr>${list(
      rows,
      () => `<tr><td>${words(3)}</td><td>${(next() * 900) | 0}</td><td>${words(1)}</td></tr>\n`,
    )}</table>\n`;
  return { words, paragraph, section, part: (i) => section(i, 1), table };
}

// ── The pages ──────────────────────────────────────────────────────────────

const styles = (rules) =>
  `<style>${list(rules, (i) => `.c${i}{margin:${i % 32}px;color:#${((i * 7919) % 900) + 100}}\n`)}</style>`;

const MENU = `<header><nav><ul>${list(
  60,
  (i) => `<li class="c${i}"><a href="/topic-${i}"><span>Topic ${i}</span></a></li>\n`,
)}</ul></nav></header>`;

const article = (title) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    author: { '@type': 'Person', name: 'Ana Brown' },
    datePublished: '2026-05-04',
  })}</script>`;

function page({ title, head = '', body }) {
  return (
    `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${title}</title>` +
    `<meta name="viewport" content="width=device-width"><meta name="description" content="${title}, ` +
    `with the numbers and the reasons.">${head}</head>\n<body>${body}</body></html>\n`
  );
}

function textPage(title, seed, sections, extra = '') {
  const { section } = writer(seed);
  return page({
    title,
    head: `${article(title)}${styles(600)}`,
    body:
      `${MENU}<main><article><h1>${title}</h1><p>By Ana Brown, <time datetime="2026-05-04">` +
      `4 May 2026</time></p><img src="/picture.png" alt="A chart of the market" width="80" height="80">` +
      `${list(sections, section)}${extra}</article></main><footer>${MENU}</footer>`,
  });
}

const KB = 1024;

const countWords = (html) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;

/** A link to another article, with the classes, the attributes and the icon that sites give it. */
const card = (words, i) =>
  `<div class="card card--wide grid-item relative flex shadow-sm rounded-lg p-4 c${i % 150}" ` +
  `data-id="${i}" data-track="related-card"><a class="card__link focus:ring-2 hover:underline" ` +
  `href="/article-${i}" aria-label="Article ${i}"><span class="card__media aspect-video">` +
  `<svg class="icon icon--small" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
  `<path d="${list(8, (n) => `M${(i + n) % 9} ${n}l3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5`)}z"/></svg></span>` +
  `<span class="card__label text-sm font-medium tracking-tight">${words(2)}</span></a></div>\n`;

/**
 * What a site of today sends: some text, and around it many links with icons and
 * the data of its framework. `length` is the number of words in the text. With `script`, the
 * browser adds more text, so the app also reads the page with a browser.
 */
function modernPage({ title, seed, kb, length, script = false }) {
  const { words, part } = writer(seed);
  let text = '';
  const left = () => length - countWords(text);
  for (let i = 0; left() > 130; i++) text += part(i);
  text += `<p>${words(left())}.</p>`;
  const build = (cards, data) =>
    page({
      title,
      head: `${article(title)}${styles(600)}${script ? '<script defer src="/app.js"></script>' : ''}`,
      body:
        `${MENU}<main><article><h1>${title}</h1>\n${text}</article></main><aside>${cards}</aside>` +
        `${script ? '<div id="root"></div>' : ''}<footer>${MENU}</footer>` +
        `<script type="application/json">${JSON.stringify(data)}</script>`,
    });
  const missing = kb * KB - build('', []).length;
  const fill = (bytes, make) => {
    const made = [];
    for (let left = bytes, i = 0; left > 0; i++) {
      made.push(make(i));
      left -= typeof made[i] === 'string' ? made[i].length : JSON.stringify(made[i]).length + 1;
    }
    return made;
  };
  const cards = fill(missing / 2, (i) => card(words, i)).join('');
  const data = fill(missing - cards.length, (id) => ({ id, slug: `item-${id}`, text: words(12) }));
  return build(cards, data);
}

/** Most of the text comes from a script, as on a React site. */
const shellPage = () =>
  page({
    title: 'A shop built in the browser',
    head: '<script defer src="/app.js"></script>',
    body: '<div id="root"></div>',
  });

const APP_SCRIPT = `
const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value });
fetch('/data.json').then((answer) => answer.json()).then(({ title, parts }) => {
  const main = document.createElement('main');
  main.append(text('h1', title));
  for (const part of parts) main.append(text('h2', part.title), ...part.lines.map((line) => text('p', line)));
  document.getElementById('root').append(main);
  // The work that a framework does when it starts.
  const end = performance.now() + 150;
  while (performance.now() < end) main.querySelectorAll('p').length;
});
`;

function appData(count) {
  const { words } = writer(5);
  const parts = Array.from({ length: count }, () => ({
    title: words(5),
    lines: Array.from({ length: 3 }, () => `${words(30)}.`),
  }));
  return JSON.stringify({ title: 'A shop built in the browser', parts });
}

/** About 3 MB: long text, a long table, and the data that many frameworks put into the page. */
function largePage() {
  const { words, table } = writer(4);
  const data = JSON.stringify(Array.from({ length: 9000 }, (_, id) => ({ id, text: words(20) })));
  const extra = `${table(9000)}<script type="application/json">${data}</script>`;
  return textPage('The complete report with all tables', 4, 500, extra);
}

function elementsPage() {
  const { words } = writer(6);
  const cell = (i) => `<div class="c${i % 600}"><span><b>${words(1)}</b></span></div>`;
  return textPage('A page with very many elements', 6, 4, `<div>${list(25_000, cell)}</div>`);
}

/** Makes every kind once. The large ones take a moment, so not for each request. */
export function makePages() {
  const typical = { title: 'How teams choose a product', seed: 7, kb: 190, length: 312 };
  const long = { title: 'What customers ask for', seed: 8, kb: 368, length: 510 };
  const normal = textPage('What changed in the market this year', 2, 14);
  return {
    small: page({
      title: 'A small shop',
      body: `<main><h1>A small shop</h1>${list(5, writer(1).paragraph)}</main>`,
    }),
    normal,
    slow: normal,
    javascript: shellPage(),
    large: largePage(),
    elements: elementsPage(),
    light: modernPage({ title: 'Our team', seed: 11, kb: 80, length: 202 }),
    medium: modernPage({ title: 'A product for teams', seed: 12, kb: 110, length: 312 }),
    typical: modernPage(typical),
    slowtypical: modernPage(typical),
    jstypical: modernPage({ ...typical, script: true }),
    long: modernPage(long),
    jslong: modernPage({ ...long, script: true }),
    guide: modernPage({ title: 'A guide in many parts', seed: 13, kb: 368, length: 1509 }),
    heavy: modernPage({ title: 'All products on one page', seed: 9, kb: 635, length: 686 }),
    bulky: modernPage({ title: 'All news on one page', seed: 14, kb: 837, length: 686 }),
    huge: modernPage({ title: 'A home page with everything', seed: 10, kb: 1300, length: 329 }),
  };
}

/** The smallest PNG file: 1 pixel. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export function createPageServer({ slowMs = SLOW_ANSWER_MS } = {}) {
  const pages = makePages();
  const html = 'text/html; charset=utf-8';
  const files = {
    // The load generator measures itself with it: this answer costs nothing.
    '/control': ['text/plain', 'ok'.repeat(5000)],
    '/robots.txt': ['text/plain', 'User-agent: *\nAllow: /\n'],
    '/app.js': ['text/javascript', APP_SCRIPT],
    '/data.json': ['application/json', appData(25)],
    // The page has its text already, the script adds a little.
    '/more.json': ['application/json', appData(2)],
    '/picture.png': ['image/png', PICTURE],
  };
  return http.createServer(async (req, res) => {
    const kind = kindOf((req.headers.host ?? '').replace(/:\d+$/, ''));
    if (req.url === '/' && SLOW_KINDS.includes(kind)) await sleep(slowMs);
    const url = req.url === '/data.json' && kind?.startsWith('js') ? '/more.json' : req.url;
    const found = url === '/' && pages[kind] ? [html, pages[kind]] : files[url];
    const [type, body] = found ?? ['text/plain', 'Not here'];
    res.writeHead(found ? 200 : 404, { 'content-type': type }).end(body);
  });
}

// Not when a test imports this file.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 80);
  createPageServer().listen(port, '0.0.0.0', () => console.log(`The pages are on port ${port}`));
  // In a container this is process 1, which ignores a signal without this.
  process.on('SIGTERM', () => process.exit(0));
}
