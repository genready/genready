/**
 * Renders a PNG twin for every article SVG in uploads/articles/.
 *
 * Why: social crawlers (X, LinkedIn, Facebook, Slack) do not rasterize SVG, so
 * an og:image pointing at our .svg heroes renders as an empty card. shared/pageMeta.ts
 * swaps .svg -> .png in og:image; this script produces the file it points at.
 *
 * uploads/ is gitignored, so this runs on the box (after deploy, or after
 * publishing an article that adds artwork). It is idempotent: a PNG newer than
 * its SVG is skipped unless --force is passed.
 *
 *   npx tsx scripts/generate-og-images.ts [--force] [--only=<slug>]
 */
import { chromium } from 'playwright-chromium';
import { promises as fs } from 'fs';
import path from 'path';

const ARTICLES_DIR = path.join(process.cwd(), 'uploads', 'articles');
const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630; // 1.91:1, the ratio X and LinkedIn crop to
const INSET = 0.9; // leave a margin so the diagram never touches the card edge
const FALLBACK_BG = '#0f172a';

/**
 * Pull a background color out of the SVG so padding blends with the artwork.
 * Charts here use either a dark slate gradient or a light card; anything
 * unrecognized falls back to the dark brand background.
 */
function detectBackground(svg: string): string {
  const gradientStop = svg.match(
    /<linearGradient[^>]*id="bg"[\s\S]*?stop-color="(#[0-9a-fA-F]{3,8})"/,
  );
  if (gradientStop) return gradientStop[1];

  const firstStop = svg.match(/stop-color="(#[0-9a-fA-F]{3,8})"/);
  if (firstStop) return firstStop[1];

  const rectFill = svg.match(/<rect[^>]*fill="(#[0-9a-fA-F]{3,8})"/);
  if (rectFill) return rectFill[1];

  return FALLBACK_BG;
}

async function isStale(svgPath: string, pngPath: string): Promise<boolean> {
  try {
    const [svgStat, pngStat] = await Promise.all([fs.stat(svgPath), fs.stat(pngPath)]);
    return svgStat.mtimeMs > pngStat.mtimeMs;
  } catch {
    return true; // no PNG yet
  }
}

async function main() {
  const force = process.argv.includes('--force');
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];

  const entries = (await fs.readdir(ARTICLES_DIR)).filter((f) => f.endsWith('.svg'));
  const targets = only ? entries.filter((f) => f === `${only}.svg` || f === only) : entries;

  if (targets.length === 0) {
    console.error(only ? `No SVG matched --only=${only}` : `No SVGs in ${ARTICLES_DIR}`);
    process.exit(1);
  }

  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: CARD_WIDTH, height: CARD_HEIGHT },
    deviceScaleFactor: 1,
  });

  let written = 0;
  let skipped = 0;
  const failed: string[] = [];

  for (const file of targets) {
    const svgPath = path.join(ARTICLES_DIR, file);
    const pngPath = path.join(ARTICLES_DIR, file.replace(/\.svg$/, '.png'));

    if (!force && !(await isStale(svgPath, pngPath))) {
      skipped++;
      continue;
    }

    try {
      const svg = await fs.readFile(svgPath, 'utf8');
      const background = detectBackground(svg);
      // The SVG is inlined rather than referenced by <img src>, so a bad file
      // fails loudly here instead of silently rendering an empty card.
      await page.setContent(
        `<style>
           html,body{margin:0;padding:0}
           body{width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;background:${background};
                display:flex;align-items:center;justify-content:center;overflow:hidden}
           svg{width:${Math.round(CARD_WIDTH * INSET)}px;height:auto;
               max-height:${Math.round(CARD_HEIGHT * INSET)}px;display:block}
         </style>${svg}`,
        { waitUntil: 'load' },
      );
      await page.screenshot({ path: pngPath });
      written++;
    } catch (err) {
      failed.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  await browser.close();

  console.log(`og images: ${written} written, ${skipped} up to date, ${failed.length} failed`);
  if (failed.length > 0) {
    for (const f of failed) console.error(`  ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
