/**
 * Build-time prerendering with Playwright.
 *
 * Starts the built app on a temp port, visits every public page,
 * saves the fully-rendered HTML to dist/prerendered/.
 *
 * Usage:
 *   node scripts/prerender.cjs                  # prerender all pages
 *   node scripts/prerender.cjs --page /blog/foo # prerender a single page
 */

const { chromium } = require('playwright-chromium');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { prerenderExitCode } = require('./build-outcome.cjs');

// Load .env file so the spawned server has DATABASE_URL etc.
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

// Ensure the server can start for prerendering without requiring real production
// secrets. These dummy values are never used for actual auth — they just prevent
// the security-config validation from throwing on startup.
const PRERENDER_DEFAULTS = {
  JWT_SECRET: 'prerender-dummy-jwt-secret-not-for-real-use',
  CSRF_SECRET: 'prerender-dummy-csrf-secret-not-for-real-use',
  SESSION_SECRET: 'prerender-dummy-session-secret-not-for-real-use',
  DATABASE_URL: process.env.DATABASE_URL || 'postgres://localhost:5432/genready',
};

for (const [key, val] of Object.entries(PRERENDER_DEFAULTS)) {
  if (!process.env[key]) process.env[key] = val;
}

const PRERENDER_PORT = 5099;
const BASE_URL = `http://127.0.0.1:${PRERENDER_PORT}`;
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PRERENDER_DIR = path.resolve(DIST_DIR, 'prerendered');
const CANONICAL_BASE = 'https://genready.ai';
const LOCALHOST_REGEX = new RegExp(
  `(href|content|url)="http://127\\.0\\.0\\.1:${PRERENDER_PORT}`,
  'g',
);

// Static pages to always prerender
const STATIC_PAGES = ['/', '/blog', '/help', '/support', '/privacy', '/terms'];

// ── Helpers ─────────────────────────────────────────────────────────────────

function log(msg) {
  const ts = new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  console.log(`  [prerender] ${ts} ${msg}`);
}

/** Wait for the server to respond on the given port */
async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
          res.resume();
          resolve();
        });
        req.on('error', reject);
        req.setTimeout(2000, () => {
          req.destroy();
          reject(new Error('timeout'));
        });
      });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`Server didn't start within ${timeoutMs}ms`);
}

/** Fetch article slugs from the API with status check and retry */
async function fetchArticleSlugs(category, attempt = 1) {
  const maxAttempts = 3;
  try {
    return await new Promise((resolve, reject) => {
      const req = http.get(`${BASE_URL}/api/articles?category=${category}&limit=500`, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode !== 200) {
            const preview = data.slice(0, 200);
            return reject(
              new Error(
                `HTTP ${res.statusCode} for /api/articles?category=${category}: ${preview}`,
              ),
            );
          }
          try {
            const parsed = JSON.parse(data);
            if (!parsed || !Array.isArray(parsed.articles)) {
              return reject(
                new Error(
                  `unexpected response shape for /api/articles?category=${category}: ${JSON.stringify(parsed).slice(0, 200)}`,
                ),
              );
            }
            resolve(parsed.articles.map((a) => a.slug));
          } catch (e) {
            reject(new Error(`JSON parse error: ${e.message}`));
          }
        });
      });
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('request timeout after 10s'));
      });
      req.on('error', reject);
    });
  } catch (err) {
    if (attempt < maxAttempts) {
      const backoffMs = attempt * 1000;
      log(
        `fetchArticleSlugs(${category}) attempt ${attempt} failed: ${err.message} — retrying in ${backoffMs}ms`,
      );
      await new Promise((r) => setTimeout(r, backoffMs));
      return fetchArticleSlugs(category, attempt + 1);
    }
    throw err;
  }
}

/** Render a page and save it */
async function renderPage(context, urlPath) {
  const page = await context.newPage();
  try {
    const url = `${BASE_URL}${urlPath}`;
    // Try networkidle first — fastest when the page settles quickly.
    // Fall back to domcontentloaded + fixed settle time if networkidle exceeds
    // 8s (some pages have legitimate background polling or refetch loops that
    // never go idle; we still want to capture the rendered DOM).
    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout: 8000 });
    } catch {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      // Give React, Suspense, and first-batch fetches ~3s to populate the DOM
      await page.waitForTimeout(3000);
    }

    // Wait for React to finish rendering (hydration, lazy components)
    await page.waitForTimeout(300);

    // Scroll to the bottom to trigger all whileInView animations (Framer Motion),
    // then back to the top so the captured HTML reflects a fully-animated state.
    /* eslint-disable no-undef -- callback runs in the browser via page.evaluate */
    await page.evaluate(async () => {
      const delay = (ms) => new Promise((r) => setTimeout(r, ms));
      // Scroll in steps so IntersectionObserver fires for each section
      const step = window.innerHeight;
      for (let y = 0; y <= document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await delay(100);
      }
      window.scrollTo(0, 0);
    });
    /* eslint-enable no-undef */
    await page.waitForTimeout(800);

    let html = await page.content();

    // Fix localhost URLs to production domain
    html = html.replace(LOCALHOST_REGEX, `$1="${CANONICAL_BASE}`);

    // Add prerender marker
    html = html.replace('</head>', '  <meta name="x-prerendered" content="true" />\n  </head>');

    // Strip inline Vite HMR / dev scripts that shouldn't be in prerendered output
    html = html.replace(/<script[^>]*data-vite[^>]*>[\s\S]*?<\/script>/gi, '');

    // Remove data-reactroot attributes (unnecessary in static HTML)
    html = html.replace(/ data-reactroot=""/g, '');

    // Determine file path
    const safePath = urlPath === '/' ? '/index' : urlPath;
    const filePath = path.resolve(PRERENDER_DIR, '.' + safePath + '.html');
    // A slug is page data: never write outside the prerender folder (audit run-3).
    if (/\.\.|[?#\\]/.test(urlPath) || !filePath.startsWith(PRERENDER_DIR + path.sep)) {
      throw new Error(`refusing to write ${urlPath} outside ${PRERENDER_DIR}`);
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, html, 'utf-8');

    const sizeKb = (Buffer.byteLength(html) / 1024).toFixed(1);
    log(`✓ ${urlPath} (${sizeKb} KB)`);
    return true;
  } catch (err) {
    log(`✗ ${urlPath} — ${err.message}`);
    return false;
  } finally {
    await page.close();
  }
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const startTime = Date.now();
  const args = process.argv.slice(2);
  const singlePage = args.indexOf('--page') !== -1 ? args[args.indexOf('--page') + 1] : null;

  // Clean prerender output dir (only for full builds)
  if (!singlePage && fs.existsSync(PRERENDER_DIR)) {
    fs.rmSync(PRERENDER_DIR, { recursive: true });
  }
  fs.mkdirSync(PRERENDER_DIR, { recursive: true });

  // Kill any orphan process squatting on PRERENDER_PORT so the new temp server
  // can bind. Orphans happen when a previous prerender was killed mid-flight.
  try {
    const { execSync } = require('child_process');
    const pids = execSync(`lsof -ti:${PRERENDER_PORT} 2>/dev/null || true`, { encoding: 'utf-8' })
      .trim()
      .split('\n')
      .filter(Boolean);
    if (pids.length > 0) {
      log(
        `Killing ${pids.length} orphan process(es) on port ${PRERENDER_PORT}: ${pids.join(', ')}`,
      );
      execSync(`kill -9 ${pids.join(' ')} 2>/dev/null || true`);
      // Give the OS a moment to release the port
      execSync('sleep 1');
    }
  } catch {
    /* ignore — lsof may not be installed, or nothing to kill */
  }

  // Start the built app on the temp port
  log('Starting app on port ' + PRERENDER_PORT + '...');
  const serverProcess = require('child_process').spawn('node', ['dist/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    // No cleanup, no scans, no other job: the live server on this database runs them.
    env: {
      ...process.env,
      PORT: String(PRERENDER_PORT),
      NODE_ENV: 'production',
      PRERENDER_SERVER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Install signal handlers so Ctrl-C / SIGTERM cleans up the child server
  const cleanup = () => {
    try {
      serverProcess.kill('SIGKILL');
    } catch {
      /* already dead */
    }
    process.exit(130);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  // Capture server output for debugging
  let serverOutput = '';
  serverProcess.stdout.on('data', (d) => (serverOutput += d.toString()));
  serverProcess.stderr.on('data', (d) => (serverOutput += d.toString()));

  try {
    await waitForServer(`${BASE_URL}/health`);
    log('Server ready.');

    // Collect pages to render
    let pages = [];
    if (singlePage) {
      pages = [singlePage];
    } else {
      pages = [...STATIC_PAGES];

      // Fetch articles in parallel
      const [blogSlugs, helpSlugs] = await Promise.all([
        fetchArticleSlugs('blog').catch((e) => {
          log(`Warning: blog fetch failed — ${e.message}`);
          return [];
        }),
        fetchArticleSlugs('help').catch((e) => {
          log(`Warning: help fetch failed — ${e.message}`);
          return [];
        }),
      ]);

      pages.push(...blogSlugs.map((s) => `/blog/${s}`));
      pages.push(...helpSlugs.map((s) => `/help/${s}`));
      log(`Found ${blogSlugs.length} blog + ${helpSlugs.length} help articles`);
    }

    log(`Prerendering ${pages.length} pages...`);

    // Launch browser — single context shared across pages (shares cookies, cache, etc.)
    const browser = await chromium.launch({
      headless: true,
      args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
    });
    const context = await browser.newContext({
      // Block unnecessary resources to speed up rendering
      userAgent: 'GenReadyPrerenderer/1.0',
    });

    // Block fonts and media during prerendering to speed things up.
    // NOTE: we intentionally do NOT block images. Some client components have
    // <img onError={...}> handlers that call setState — aborting the image
    // triggers an infinite re-render loop that never lets the page go idle.
    // Images are served locally from dist/public/assets and are cheap.
    await context.route(/\.(woff2?|ttf|eot|mp4|mp3|wav|webm|mov)(\?.*)?$/i, (route) =>
      route.abort(),
    );
    // Block external analytics entirely — they're flaky in the prerender env.
    await context.route(/(^|\W)analytics\.hdrobots\.com/i, (route) => route.abort());

    // Render pages concurrently (4 at a time — single browser context is more efficient)
    let succeeded = 0;
    const failedPages = [];
    const concurrency = 4;
    for (let i = 0; i < pages.length; i += concurrency) {
      const batch = pages.slice(i, i + concurrency);
      const results = await Promise.all(batch.map((p) => renderPage(context, p)));
      results.forEach((ok, j) => (ok ? succeeded++ : failedPages.push(batch[j])));
    }

    // A busy host (production scans run on the same box) times pages out.
    // Try each failed page once more, one at a time.
    const stillFailed = [];
    if (failedPages.length > 0) {
      log(`Retrying ${failedPages.length} failed page(s) one at a time...`);
      for (const p of failedPages) {
        if (await renderPage(context, p)) succeeded++;
        else stillFailed.push(p);
      }
    }

    await browser.close();

    const failed = stillFailed.length;
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    log(`Done! ${succeeded} succeeded, ${failed} failed (${elapsed}s total)`);

    // Prerendered pages are a fallback below SSR: a few failures are a
    // warning. Most pages failing means the new server is broken.
    const code = prerenderExitCode({ succeeded, failed });
    if (failed > 0 && code === 0) {
      log(
        `Warning: ${failed} page(s) not prerendered, SSR still serves them: ${stillFailed.join(', ')}`,
      );
    }
    if (code !== 0) {
      process.exitCode = code;
      return;
    }
  } catch (err) {
    console.error('Prerender failed:', err.message);
    if (serverOutput) {
      console.error('Server output:\n', serverOutput.slice(-500));
    }
    process.exit(1);
  } finally {
    serverProcess.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1000));
    if (!serverProcess.killed) serverProcess.kill('SIGKILL');
  }
}

main();
