/* global document, innerWidth */
/* eslint-disable @typescript-eslint/no-unused-vars, no-unused-vars */
/** Temporary: pictures of a new self-hosted copy, on a computer and on a phone. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { Copy, Visitor } from './stack-copy.mjs';
import {
  createFirstAccount,
  newAccount,
  start,
  startScan,
  VERSION,
  waitFor,
} from './stack-steps.mjs';

mkdirSync('look', { recursive: true });
const copy = new Copy({
  name: 'look',
  port: 3939,
  version: VERSION,
  composeText: readFileSync('docker-compose.yml', 'utf8'),
});
const account = newAccount();
let n = 0;
const problems = [];

async function shot(page, size, name, full = false) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(700);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) problems.push(`${size} ${name}: ${wide} px too wide`);
  await page.screenshot({
    path: `look/${size}-${String(++n).padStart(2, '0')}-${name}.png`,
    fullPage: full,
  });
}

let refusedId;
let otherSiteId;
/** The menu of the signed-in app: who is signed in, no plan name, nothing too wide. */
async function checkMenu(page, where) {
  const nav = page
    .getByRole('navigation', { name: 'Main', exact: true })
    .filter({ has: page.getByTestId('sidebar-user-profile') });
  const text = await nav.innerText({ timeout: 3000 }).catch(() => null);
  if (text === null) return console.log(`${where}: no menu`);
  const footer = await page.getByTestId('sidebar-user-profile').innerText();
  console.log(`${where} menu: ${text.replace(/\s+/g, ' ')}`);
  if (!footer.includes(account.email)) problems.push(`${where}: the menu has no email`);
  if (/\b(free|pro|agency|plan|self-?host\w*|upgrade)\b/i.test(footer))
    problems.push(`${where}: plan name in the menu: ${footer}`);
  const wide = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
  if (wide > 0) problems.push(`${where}: the menu is ${wide} px too wide`);
  // The open site stands as text above its parts. The control for the choice of a site is gone.
  const onSite = /\/dashboard\/domains\/[^/]+/.test(page.url());
  const openSite = nav.getByTestId('open-site');
  const name = (await openSite.count()) ? (await openSite.innerText()).trim() : null;
  if (onSite !== (name !== null) || (onSite && !name))
    problems.push(`${where}: open site in the menu: ${name}`);
}

/** The width of the menu: keys, saved values, small windows. */
async function checkWidth(page, size, siteId, otherId) {
  const handle = page.getByRole('separator', { name: 'Width of the menu' });
  const now = async () => Math.round((await handle.locator('..').boundingBox()).width);
  const expect = (what, got, low, high = low) => {
    console.log(`${size} width ${what}: ${got}`);
    if (got < low || got > high)
      problems.push(`${size} width ${what}: ${got}, not ${low} to ${high}`);
  };
  await page.goto(`/dashboard/domains/${siteId}`);
  expect('at the start', await now(), 288);
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  expect('after one key', await now(), 304);
  await page.keyboard.press('End');
  expect('widest', await now(), 480);
  await page.reload();
  expect('widest after a reload', await now(), 480);
  await shot(page, size, 'width-widest');
  for (const width of [1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [
      '/dashboard/scans',
      '/dashboard/domains',
      `/dashboard/domains/${siteId}/pages`,
      '/scheduled-scans',
      '/api-keys',
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle').catch(() => {});
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) problems.push(`${width} px, widest menu, ${path}: ${over} px too wide`);
    }
    const widest = Math.max(248, Math.min(480, width - 720));
    expect(`in a window of ${width} px`, await now(), widest);
    await shot(page, size, `width-window-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [saved, low, high] of [
    ['broken', 288, 288],
    ['-50', 288, 288],
    ['Infinity', 288, 288],
    ['99999', 480, 480],
    ['5', 220, 220],
  ]) {
    await page.evaluate((v) => localStorage.setItem('genready_sidebar_width', v), saved);
    await page.reload();
    expect(`with the saved value ${saved}`, await now(), low, high);
  }
  await shot(page, size, 'width-smallest');
  await handle.dblclick();
  expect('after a double click', await now(), 288);
  // The list of sites is now the way to change the site.
  await page.goto(`/dashboard/domains/${siteId}/issues`);
  await page.getByRole('list', { name: 'List of sites' }).getByText('example.org').click();
  await page
    .waitForURL(new RegExp(`/dashboard/domains/${otherId}`), { timeout: 10_000 })
    .catch(() => problems.push(`${size}: a click on the other site stays on ${page.url()}`));
  await shot(page, size, 'other-site');
  const open = await page.getByTestId('open-site').innerText();
  console.log(`other site: ${page.url().replace(copy.url(), '')} ${open}`);
  if (open.trim() !== 'example.org') problems.push(`${size}: open site is ${open}`);
}
async function tour(browser, size, viewport, reportId, siteId, state) {
  const context = await browser.newContext({
    viewport,
    baseURL: copy.url(),
    isMobile: viewport.width < 500,
    hasTouch: viewport.width < 500,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) =>
    problems.push(`${size} ${state} page error: ${e.message.slice(0, 200)}`),
  );
  page.on(
    'console',
    (m) =>
      m.type() === 'error' &&
      problems.push(`${size} ${state} console: ${m.text().slice(0, 200)} ${page.url()}`),
  );
  page.on(
    'response',
    (r) =>
      r.status() >= 400 &&
      problems.push(
        `${size} ${state} ${r.status()} ${r.request().method()} ${r.url().replace(copy.url(), '')}`,
      ),
  );
  await page.goto('/auth/login');
  if (state === 'empty') await shot(page, size, 'login');
  await page.getByLabel('Email or username').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByTestId('button-login').click();
  await page.waitForURL(/\/dashboard\/(scans|domains)$/);
  await page.goto('/dashboard/scans');
  await shot(page, size, `${state}-scans`);
  const pages =
    state === 'empty'
      ? { sites: '/dashboard/domains', schedules: '/scheduled-scans' }
      : {
          sites: '/dashboard/domains',
          site: `/dashboard/domains/${siteId}`,
          'site-visibility': `/dashboard/domains/${siteId}/visibility`,
          'site-search': `/dashboard/domains/${siteId}/search`,
          'site-bots': `/dashboard/domains/${siteId}/bots`,
          'site-issues': `/dashboard/domains/${siteId}/issues`,
          'site-pages': `/dashboard/domains/${siteId}/pages`,
          'site-agent-readiness': `/dashboard/domains/${siteId}/agent-readiness`,
          'site-settings': `/dashboard/domains/${siteId}/settings`,
          'report-summary': `/report/${reportId}?tab=summary`,
          'report-fixes': `/report/${reportId}?tab=fixes`,
          'report-content': `/report/${reportId}?tab=content`,
          'report-crawlability': `/report/${reportId}?tab=crawlability`,
          'report-agent-readiness': `/report/${reportId}?tab=agent-readiness`,
          'report-ai-view': `/report/${reportId}?tab=ai-view`,
          'report-history': `/report/${reportId}?tab=history`,
          'report-refused': `/report/${refusedId}`,
          profile: '/profile',
          branding: '/profile/branding',
          keys: '/api-keys',
          apps: '/connected-apps',
          admin: '/admin',
          home: '/',
          api: '/docs/api',
          mcp: '/docs/mcp',
        };
  for (const [name, path] of Object.entries(pages)) {
    const answer = await page.goto(path);
    await shot(page, size, `${state}-${name}`, name.startsWith('report'));
    if (viewport.width > 500) await checkMenu(page, `${size} ${state}-${name}`);
    const text = await page.locator('body').innerText();
    const found = text.match(
      /pricing|\bupgrade\b|paid plan|free account|sign up|billing|white-label/gi,
    );
    if (found) problems.push(`${size} ${state}-${name}: text ${[...new Set(found)].join(', ')}`);
    console.log(
      `${size} ${state}-${name} ${answer?.status()} ${page.url().replace(copy.url(), '')}`,
    );
  }
  if (state === 'used' && viewport.width > 500)
    await checkWidth(page, size, siteId, otherSiteId).catch((e) =>
      problems.push(`${size}: check of the width stopped: ${e.message.slice(0, 200)}`),
    );
  await page.goto('/dashboard/scans');
  if (viewport.width < 500) {
    const open = page.getByRole('button', { name: /menu/i }).first();
    await open.click().then(
      async () => {
        await shot(page, size, `${state}-menu`);
        await checkMenu(page, `${size} ${state}-menu`);
      },
      (e) => problems.push(`${size}: no menu button ${e.message.slice(0, 80)}`),
    );
  }
  const help = page.getByRole('button', { name: 'Help and docs' });
  await help.click({ timeout: 5000 }).then(
    () => shot(page, size, `${state}-help-menu`),
    (e) => problems.push(`${size}: help menu ${e.message.slice(0, 80)}`),
  );
  await context.close();
}

/** Pages that only the cloud has. A copy must answer 404 and must not link them on itself. */
const CLOUD_PAGES = [
  '/site-scans',
  '/ai-visibility',
  '/ai-bot-visits',
  '/pricing',
  '/for-agencies',
  '/help',
  '/support',
  '/how-the-score-works',
  '/bot',
  '/blog',
  '/wordpress',
  '/js-rendering',
  '/privacy',
];
const CLOUD_WORDS =
  /pricing|\bupgrade\b|paid plan|free (?:account|plan|trial)|\btrial\b|sign up|billing|pro plan|agency plan|\$\d+|claude directory|contact support/gi;

/** The public pages of step 3, without an account: status, texts, links, width. */
async function publicTour(browser, size, viewport) {
  const phone = viewport.width < 500;
  const context = await browser.newContext({
    viewport,
    baseURL: copy.url(),
    isMobile: phone,
    hasTouch: phone,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) =>
    problems.push(`${size} public page error: ${e.message.slice(0, 200)} ${page.url()}`),
  );
  const links = new Map();
  for (const path of [
    '/',
    '/docs/api',
    '/docs/mcp',
    '/docs/mcp#chatgpt',
    '/docs/mcp#claude',
    '/docs/mcp#hermes',
    '/no-such-page',
  ]) {
    const name = `public-${path.replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '') || 'home'}`;
    const answer = await page.goto(path);
    if (path.includes('#')) await page.reload();
    await shot(page, size, name, !path.includes('#'));
    const text = await page.locator('body').innerText();
    writeFileSync(`look/${size}-${name}.txt`, text);
    const found = text.match(CLOUD_WORDS);
    if (found) problems.push(`${size} ${name}: text ${[...new Set(found)].join(', ')}`);
    for (const href of await page.locator('a[href]').evaluateAll((all) => all.map((a) => a.href)))
      links.set(href.split('#')[0], [...(links.get(href.split('#')[0]) ?? []), name]);
    console.log(
      `${size} ${name} ${answer?.status()} ${await page.title()} | ${page.url().replace(copy.url(), '')}`,
    );
  }
  await page.goto('/docs/mcp');
  const button = phone
    ? page.getByRole('button', { name: /^docs/i }).first()
    : page.getByRole('navigation', { name: /^docs/i }).first();
  await (phone ? button.click({ timeout: 5000 }) : button.waitFor({ timeout: 5000 })).then(
    () => shot(page, size, 'public-docs-index'),
    (e) => problems.push(`${size}: docs index ${e.message.slice(0, 80)}`),
  );
  if (phone) {
    await page.goto('/docs/mcp');
    await page
      .getByRole('button', { name: /menu/i })
      .first()
      .click({ timeout: 5000 })
      .then(
        () => shot(page, size, 'public-menu'),
        (e) => problems.push(`${size}: public menu ${e.message.slice(0, 80)}`),
      );
  }
  for (const [href, from] of links) {
    const own = href.startsWith(copy.url());
    console.log(`${size} link ${own ? '' : 'OUT '}${href} <- ${[...new Set(from)].join(' ')}`);
    if (!own) continue;
    const answer = await context.request.get(href);
    if (answer.status() >= 400)
      problems.push(`${size} dead link ${href} ${answer.status()} <- ${from[0]}`);
  }
  if (!phone)
    for (const path of CLOUD_PAGES) {
      const answer = await page.goto(path);
      console.log(`cloud page ${path} ${answer?.status()} ${await page.title()}`);
      if (answer?.status() !== 404) problems.push(`cloud page ${path} answers ${answer?.status()}`);
      if (path === '/site-scans') await shot(page, size, 'cloud-page-hidden');
    }
  await context.close();
}

/** A report as a visitor without an account: the list of fixes is open, nothing asks for a plan. */
async function checkVisitorReport(browser, reportId) {
  const context = await browser.newContext({ baseURL: copy.url() });
  const page = await context.newPage();
  for (const tab of ['summary', 'fixes']) {
    const answer = await page.goto(`/report/${reportId}?tab=${tab}`);
    await shot(page, 'wide', `visitor-report-${tab}`, true);
    const text = await page.locator('body').innerText();
    writeFileSync(`look/visitor-report-${tab}.txt`, text);
    console.log(`visitor report ${tab}: ${answer?.status()}, ${text.length} characters`);
    const found = text.match(CLOUD_WORDS) ?? [];
    if (/see plans|unlock|locked/i.test(text)) found.push('plans or lock');
    if (found.length) problems.push(`visitor report ${tab}: text ${found.join(', ')}`);
  }
  const report = await (await context.request.get(`/api/report/${reportId}`)).json();
  console.log(
    `visitor report locked parts: ${JSON.stringify(report.locked ?? report.lockedSections ?? null)}`,
  );
  await context.close();
}

/** Signs in with the page of the copy. */
async function signedIn(browser) {
  const context = await browser.newContext({
    baseURL: copy.url(),
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`0.1.4 page error: ${e.message.slice(0, 200)}`));
  await page.goto('/auth/login');
  await page.getByLabel('Email or username').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByTestId('button-login').click();
  await page.waitForURL(/\/dashboard\/(scans|domains)$/);
  return page;
}
const expectThat = (what, ok, came = '') => {
  console.log(`0.1.4 ${ok ? 'ok   ' : 'WRONG'} ${what} ${came}`);
  if (!ok) problems.push(`0.1.4 ${what} ${came}`);
};

/** #110: a copy shows no snapshot, and its server answers "hidden" and starts nothing. */
async function checkNoSnapshot(browser, visitor, reportId) {
  const page = await signedIn(browser);
  const asked = [];
  page.on('request', (r) => r.url().includes('ai-snapshot') && asked.push(r.url()));
  await page.goto(`/dashboard/report/${reportId}`);
  await shot(page, 'wide', 'no-snapshot', true);
  const text = await page.locator('body').innerText();
  expectThat(
    'the report has no snapshot card',
    (await page.getByTestId('snapshot-offer').count()) === 0 && !/snapshot/i.test(text),
  );
  expectThat('the page does not ask for the snapshot', asked.length === 0, asked.join(' '));
  const get = await visitor.api(`/api/report/${reportId}/ai-snapshot`);
  expectThat(
    'GET ai-snapshot',
    get.status === 200 && /"hidden"/.test(get.text),
    `${get.status} ${get.text.slice(0, 200)}`,
  );
  const post = await visitor.post(`/api/report/${reportId}/ai-snapshot`, {});
  expectThat(
    'POST ai-snapshot starts nothing',
    !/"(running|done|started)"/.test(post.text),
    `${post.status} ${post.text.slice(0, 200)}`,
  );
  await page.context().close();
}

/** #111: a real cancel through the API. */
async function checkCancel(browser, visitor) {
  const key = await visitor.post('/api/keys', { name: 'cancel' });
  const auth = { authorization: `Bearer ${key.data?.key}`, 'content-type': 'application/json' };
  const page = await signedIn(browser);
  const { data } = await startScan(visitor, 'https://docs.python.org/3/library/asyncio.html');
  const opened = page.goto(`/dashboard/report/${data.jobId}`);
  const answer = await fetch(`${copy.url()}/api/v1/reports/${data.jobId}/cancel`, {
    method: 'POST',
    headers: auth,
  });
  expectThat(
    'the cancel is accepted',
    answer.ok,
    `${answer.status} ${(await answer.text()).slice(0, 200)}`,
  );
  await opened;
  const title = page.getByText('This page scan was cancelled');
  await title.waitFor({ timeout: 20_000 }).catch(() => {});
  expectThat('the open report says cancelled without a reload', (await title.count()) > 0);
  await shot(page, 'wide', 'cancelled-report', true);
  await page.goto('/dashboard/scans');
  await shot(page, 'wide', 'cancelled-list', true);
  const text = await page.locator('main').first().innerText();
  expectThat(
    'the list says Cancelled, not Scanning',
    /cancelled/i.test(text) && !/scanning/i.test(text),
  );
  await new Promise((r) => setTimeout(r, 30_000));
  const later = await visitor.api(`/api/report/${data.jobId}/status`);
  expectThat(
    'it stays cancelled after 30 seconds',
    later.data?.status === 'cancelled',
    later.data?.status,
  );
  await page.context().close();
}

/** The tabs of a page report: each click shows its own part, also the first tab again. */
async function checkTabs(browser, reportId) {
  const page = await signedIn(browser);
  for (const path of [
    `/dashboard/report/${reportId}`,
    `/dashboard/report/${reportId}?tab=content`,
  ]) {
    await page.goto(path);
    const group = page.getByRole('radiogroup', { name: 'Report' });
    await group.waitFor();
    for (const name of [
      'Content',
      'Summary',
      'Fixes',
      'Summary',
      'Content',
      'History',
      'Content',
    ]) {
      await group.getByText(name, { exact: true }).click();
      await page.waitForTimeout(500);
      const { selected, parts } = await page.evaluate(() => ({
        selected: document
          .querySelector('[role=radiogroup][aria-label=Report] input:checked')
          ?.closest('label')?.innerText,
        parts: [...document.querySelectorAll('details')]
          .filter((d) => d.checkVisibility() && !d.parentElement?.closest('details'))
          .map((d) => d.textContent.trim().slice(0, 25)),
      }));
      const right = selected === name && parts.length === 1 && parts[0].startsWith(name);
      expectThat(`tab ${name} opens`, right, `selected ${selected} | shown ${parts.join(', ')}`);
    }
  }
  await shot(page, 'wide', 'tabs', true);
  await page.context().close();
}

/** #106: the last site report stays while a new site scan waits for the choice of the sections. */
async function checkSiteScan(browser, visitor) {
  const made = await visitor.post('/api/domains', { hostname: 'genready.ai' });
  const siteId = made.data?.domain?.id ?? made.data?.id;
  const read = async (id) => {
    await new Promise((r) => setTimeout(r, 4000));
    return (await visitor.api(`/api/site-analyses/${id}`)).data?.siteAnalysis;
  };
  const discover = async () => {
    const run = await visitor.post(`/api/domains/${siteId}/site-analyses`, {});
    const id = run.data?.siteAnalysisId;
    const state = await waitFor(180, async () => {
      const s = (await read(id))?.status;
      return s && s !== 'discovering' && s;
    });
    console.log(`site scan ${run.status} ${id} ${state} ${id ? '' : run.text.slice(0, 200)}`);
    return { id, state };
  };
  const one = await discover();
  expectThat(
    'the first site scan waits for the sections',
    one.state === 'awaiting_curation',
    one.state,
  );
  const sections = (await read(one.id))?.sections ?? [];
  console.log(
    `sections ${sections
      .map((x) => x.signature)
      .join(' ')
      .slice(0, 300)}`,
  );
  const chosen = await visitor.post(`/api/site-analyses/${one.id}/curate`, {
    sections: sections.slice(0, 3).map(({ signature }) => ({ signature, sampleSize: 1 })),
    extraUrls: ['https://genready.ai/'],
  });
  console.log(`curate ${chosen.status} ${chosen.text.slice(0, 200)}`);
  const ended = await waitFor(420, async () => {
    const s = (await read(one.id))?.status;
    return /^(complete|failed)$/.test(s) && s;
  });
  expectThat('the first site scan is complete', ended === 'complete', `${ended}`);
  const page = await signedIn(browser);
  await page.goto(`/dashboard/domains/${siteId}`);
  await shot(page, 'wide', 'site-first', true);
  const two = await discover();
  expectThat(
    'the second site scan is not complete',
    !/^(complete|failed)$/.test(two.state),
    two.state,
  );
  await page.goto(`/dashboard/domains/${siteId}`);
  await shot(page, 'wide', 'site-second-waits', true);
  const answer = (await visitor.api(`/api/domains/${siteId}`)).data;
  expectThat(
    'the server sends the last complete scan',
    answer?.lastCompleteSiteAnalysis?.id === one.id,
  );
  const shown = await page.locator('main').first().innerText();
  expectThat(
    'the overview still shows the score',
    /Site Health Score/i.test(shown),
    shown.slice(-300).replace(/\n/g, ' '),
  );
  await page.goto(`/dashboard/domains/${siteId}/issues`);
  await shot(page, 'wide', 'site-second-issues', true);
  await page.context().close();
}

const sizes = [
  ['wide', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
];
let browser;
try {
  await start(copy, 'the copy starts');
  const visitor = new Visitor(copy.url());
  browser = await chromium.launch();
  const first = await browser.newPage({ viewport: sizes[0][1], baseURL: copy.url() });
  await first.goto('/');
  await shot(first, 'wide', 'first-account');
  await createFirstAccount(visitor, account);
  const { data } = await startScan(visitor, 'https://www.python.org/about/');
  await waitFor(240, async () =>
    /^(complete|failed)$/.test(
      (await visitor.api(`/api/report/${data.jobId}/status`)).data?.status,
    ),
  );
  const refused = await startScan(visitor, 'https://httpbin.org/status/403');
  refusedId = refused.data.jobId;
  await waitFor(120, async () =>
    /^(complete|failed)$/.test((await visitor.api(`/api/report/${refusedId}/status`)).data?.status),
  );
  const site = await visitor.post('/api/domains', { hostname: 'example.com' });
  console.log('site', site.status, site.text.slice(0, 200));
  const siteId = site.data?.domain?.id ?? site.data?.id;
  const other = await visitor.post('/api/domains', { hostname: 'example.org' });
  otherSiteId = other.data?.domain?.id ?? other.data?.id;
  await checkVisitorReport(browser, data.jobId);
  for (const [name, part] of [
    ['tabs', () => checkTabs(browser, data.jobId)],
    ['snapshot', () => checkNoSnapshot(browser, visitor, data.jobId)],
    ['cancel', () => checkCancel(browser, visitor)],
    ['site scan', () => checkSiteScan(browser, visitor)],
  ])
    await part().catch((e) => problems.push(`0.1.4 ${name} stopped: ${e.message.slice(0, 300)}`));
} finally {
  console.log(`\nPROBLEMS (${problems.length})\n${[...new Set(problems)].join('\n')}`);
  await browser?.close();
}
