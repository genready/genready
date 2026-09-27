/**
 * Renders client/public/og-default-v2.png, the branded og:image fallback used by
 * shared/pageMeta.ts when a page has no artwork of its own.
 *
 * The card is light on purpose: the logo is dark slate, and on a dark card it
 * disappears in link previews. Edit the markup below and re-run to change it.
 *
 *   npx tsx scripts/generate-og-default.ts
 */
import { chromium } from 'playwright-chromium';
import { promises as fs } from 'fs';
import path from 'path';

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;
const LOGO_PATH = path.join(
  process.cwd(),
  'attached_assets',
  'genready-ai-logo-150px_1764620632963.png',
);
const OUT_PATH = path.join(process.cwd(), 'client', 'public', 'og-default-v2.png');

function cardHtml(logoDataUri: string): string {
  return `<!doctype html>
<html><head><style>
  :root {
    --ink: #0f172a;
    --ink-soft: #334155;
    --muted: #64748b;
    --accent: #0369a1;
    --paper: #f8fafc;
  }
  html, body { margin: 0; padding: 0; }
  body {
    width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; overflow: hidden; position: relative;
    font-family: 'Ubuntu Sans', 'Inter', 'Helvetica Neue', Arial, sans-serif;
    color: var(--ink);
    background:
      radial-gradient(circle at 92% 8%, rgba(14, 165, 233, 0.16), transparent 42%),
      radial-gradient(circle at 78% 110%, rgba(3, 105, 161, 0.10), transparent 45%),
      linear-gradient(135deg, #ffffff 0%, var(--paper) 55%, #eef4f9 100%);
  }
  body::before {
    content: ''; position: absolute; inset: 0;
    background-image:
      linear-gradient(rgba(15, 23, 42, 0.045) 1px, transparent 1px),
      linear-gradient(90deg, rgba(15, 23, 42, 0.045) 1px, transparent 1px);
    background-size: 48px 48px;
    mask-image: linear-gradient(90deg, transparent 0%, #000 55%, #000 100%);
  }
  .bar { position: absolute; left: 0; top: 0; bottom: 0; width: 10px; background: var(--accent); }
  .wrap { position: relative; padding: 64px 80px 0 90px; }
  .brand { display: flex; align-items: center; gap: 22px; }
  .brand img { width: 96px; height: 96px; display: block; }
  .brand span { font-size: 54px; font-weight: 700; letter-spacing: -1px; color: var(--ink); }
  h1 {
    margin: 54px 0 0; font-size: 76px; line-height: 1.04; font-weight: 800;
    letter-spacing: -2px; color: var(--ink);
  }
  h1 em { font-style: normal; color: var(--accent); }
  p { margin: 28px 0 0; max-width: 760px; font-size: 30px; line-height: 1.4; color: var(--ink-soft); }
  .foot {
    position: absolute; left: 90px; right: 80px; bottom: 48px;
    display: flex; align-items: center; gap: 18px; font-size: 24px; color: var(--muted);
  }
  .foot strong { color: var(--ink); font-weight: 700; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
</style></head>
<body>
  <div class="bar"></div>
  <div class="wrap">
    <div class="brand"><img src="${logoDataUri}" alt=""><span>GenReady</span></div>
    <h1>Is your site ready<br>to be <em>cited by AI?</em></h1>
    <p>AI readiness analysis for ChatGPT, Perplexity, and the agents that read your site.</p>
  </div>
  <div class="foot"><strong>genready.ai</strong><span class="dot"></span><span>Free scan in under 60 seconds</span></div>
</body></html>`;
}

async function main() {
  const logo = await fs.readFile(LOGO_PATH);
  const logoDataUri = `data:image/png;base64,${logo.toString('base64')}`;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: CARD_WIDTH, height: CARD_HEIGHT },
      deviceScaleFactor: 1,
    });
    await page.setContent(cardHtml(logoDataUri), { waitUntil: 'load' });
    await page.screenshot({ path: OUT_PATH });
  } finally {
    await browser.close();
  }
  console.log(`wrote ${path.relative(process.cwd(), OUT_PATH)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
