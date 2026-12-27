/** Pages that together reach every step of a scan that reads the page. */
const WORDS =
  'the market of 2025 grew because customers wanted better tools and Google said that quality matters for every company'.split(
    ' ',
  );

/** `count` words in sentences of 13. */
export const prose = (count: number, start = 0) =>
  Array.from(
    { length: count },
    (_, i) => WORDS[(i * 7 + start) % WORDS.length] + ((i + 1) % 13 ? ' ' : '. '),
  ).join('');

const article = `\uFEFF<!DOCTYPE html><html lang="en"><head><title>Best tools &amp; reviews | Acme</title>
<meta name="description" content="A review"><meta name="robots" content="noai, index"><link rel="canonical" href="https://a.test/x">
<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">
<meta property="article:modified_time" content="2026-05-02"><style>.a{}</style>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme"},{"@type":["Product"],"name":"Tool","offers":{"@type":"Offer","price":"3"}}]}</script>
<script type="application/ld+json">{broken</script><script type="text/webmcp">navigator.modelContext.x</script></head>
<body><header><nav><a href="/a">A</a><a href="https://other.test/">B</a></nav><h2>Menu heading</h2></header>
<div class="cookie-consent" role="dialog"><p>We use cookies.</p><a href="https://cookie.test/">c</a></div>
<main><article><header><h1>Best <em>tools</em></h1><p>By Ana <a href="https://ana.test">Ana</a></p></header>
<h2>First part</h2><p>${prose(90)}</p><p hidden>Hidden 55% text</p>
<blockquote>"This is the best tool that we have ever used in our company"</blockquote><cite>Bob Stone</cite>
<h4>Jump</h4><p>${prose(60, 3)} \u200B\u200B joined \u2060 text</p><ul><li>42% of users</li><li>$3.5 million in sales in 2025</li></ul>
<h2>First part</h2><p>${prose(80, 5)}</p><table><tr><th>Name</th><th>Price</th></tr><tr><td>Tool</td><td>$350.50</td></tr></table>
<aside><h3>Aside</h3><p>${prose(40)}</p><a href="https://aside.test/">x</a></aside>
<h3>Markup</h3><div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Tool</span><span itemprop="price">3</span></div>
<div vocab="https://schema.org/" typeof="Person"><span property="name">Ana</span></div>
<div class="testimonial-quote"><p>"The numbers of this product are great and the team said so"</p><span class="author">Eva Lee</span></div>
<img src="/a.png" alt="A"><img src="/b.jpg"><template><p>In template 77%</p><script>x</script></template>
<svg><title>Icon</title><path d="M0"/></svg><noscript><p>No script</p></noscript><div style="display:none"><p>None 12%</p></div>
<div class="paywall-overlay"><p>Subscribe to continue reading</p></div><details class="faq"><summary>Q?</summary>A</details>
<footer><p>Note of the article</p></footer></article></main><footer><p>Copyright 2026</p><a href="https://twitter.com/x">t</a></footer></body></html>`;

const broken = `<html><head><title>Broken <b>page</title><body><h1>Unclosed heading<p>First ${prose(60)}<div><p>Second <b><i>bold</b> italic</i> ${prose(50)}
<table><tr><td>cell 45%<p>in cell</table><li>loose item 12 users<ul><li>one<li>two</ul></div></div></section>
<a href="https://x.test/">link<a href="/y">second</a><p class="quote" class="b" =x>"${prose(20)}"</p></form><form><p>${prose(40)}</form>
<script>var a = "</div>";</script><h3>Last part</h3><p>${prose(40)}<!-- open comment <p>gone</p>`;

/** Formatting tags that a template never closes: the parser opens them again in each paragraph. */
const openTags = `<html lang="en"><head><title>Open tags</title></head><body><main><h1>Open tags</h1>
<p>${Array.from({ length: 30 }, (_, i) => `<b class="b${i}" title="Part ${i}"><a href="/p-${i}">`).join('word ')}${prose(20)}</p>
${Array.from({ length: 25 }, (_, i) => `<h2>Part ${i}</h2><p>${prose(30, i)}</p>`).join('\n')}
<table><tr><td>${prose(20)}</td></tr><i>loose ${prose(5)}</table></main></body></html>`;

const LEVELS = 300;
const deep = `<html><head><title>Deep page</title></head><body><main><h1>Deep</h1><h2>Part</h2><p>${prose(200)}</p>
${'<div><span>'.repeat(LEVELS)}<p>${prose(30)}</p>${'</span></div>'.repeat(LEVELS)}<h2>End</h2><p>${prose(50)}</p></main></body></html>`;

const app = `<html lang="en"><head><title>App</title></head><body><header><nav><a href="/r">raw</a></nav></header>
<main><h1>Raw title</h1><p>${prose(120)}</p></main><div id="root"></div><script src="/app.js"></script></body></html>`;

const long = `<html lang="en"><head><title>A long page</title></head><body><main><h1>A long page</h1>
${Array.from({ length: 40 }, (_, i) => `<section><h2>Part ${i}</h2><p>${prose(60, i)}</p></section>`).join('\n')}</main>
<aside>${Array.from({ length: 300 }, (_, i) => `<div class="card c${i}"><a href="/a-${i}">Item ${i}</a></div>`).join('')}</aside></body></html>`;

export const SCAN_PAGES: Record<string, string> = {
  article,
  broken,
  openTags,
  deep,
  app,
  long,
  cookieBody: article.replace('<body>', '<body class="cookie-page">'),
  tooDeep: `<html><body>${'<div>'.repeat(1500)}${prose(100)}</body></html>`,
  noMarkup: prose(120),
  empty: '',
};

/** The page `app` after its script ran: other text, and more of it. */
export const RENDERED_APP = app.replace(
  /<main>[\s\S]*<\/main>/,
  `<main><h1>Rendered title</h1><h2>New</h2><p>${prose(260, 4)}</p><a href="https://new.test/">n</a>
  <table><tr><th>Y</th></tr><tr><td>88.5%</td></tr></table></main>`,
);
