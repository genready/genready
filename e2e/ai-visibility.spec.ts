import { test, expect, type Locator, type Page } from '@playwright/test';
import type { BriefView, GapList } from '../shared/aiGapTypes';
import type {
  AiVisibilityOverview,
  AnswerView,
  ProfileSaveBody,
  ProfileView,
  PromptRow,
  RunResult,
  SetupDraft,
  WeekView,
} from '../shared/aiVisibilityTypes';
import { FIXTURE_DOMAIN, openFixtureDomain } from './fixtures';

/**
 * The "AI visibility" section on the domain dashboard: the setup, the numbers,
 * one answer, and the delayed state.
 *
 * The AI engines are asked by a job on the server, where page.route cannot see
 * it, so the spec mocks GenReady's own AI visibility routes. The fixture domain
 * is not verified, so the domain route is changed on its way to the page. Run
 * the spec against a local server on the e2e test database, never against
 * production. No request of the spec reaches an AI visibility route.
 *
 * The gap list and the briefs have their own mocked routes (gaps, briefs).
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5055
 *   E2E_STORAGE_STATE=<saved Pro session>
 *   E2E_DOMAIN=<hostname>                     # optional, see fixtures.ts
 */
const DOMAIN = /\/api\/domains\/[0-9a-f-]{36}$/;
// With /api/, or it also matches the source files of a dev server.
const ANY_AI_VISIBILITY = /\/api\/(.*\/)?ai-visibility(\/|\?|$)/;
const OVERVIEW = /\/api\/domains\/[^/]+\/ai-visibility\?range=/;
const PROMPTS = /\/api\/domains\/[^/]+\/ai-visibility\/prompts$/;
const ANSWER = /\/api\/domains\/[^/]+\/ai-visibility\/answers\/[^/]+$/;
const SETUP = /\/api\/domains\/[^/]+\/ai-visibility\/setup$/;
const SETUP_SOURCE = /\/api\/domains\/[^/]+\/ai-visibility\/setup-source$/;
const PROFILE = /\/api\/domains\/[^/]+\/ai-visibility\/profile$/;
const COUNTRIES = /\/api\/ai-visibility\/countries$/;
const GAPS = /\/api\/domains\/[^/]+\/ai-visibility\/gaps$/;
const BRIEFS = /\/api\/domains\/[^/]+\/ai-visibility\/briefs$/;
const BRIEF = /\/api\/domains\/[^/]+\/ai-visibility\/briefs\/[^/]+$/;

const ENGINES = ['chatgpt', 'aioverview', 'aimode', 'gemini'] as const;
const DAY_MS = 86_400_000;

const PROBLEM_PROMPT = 'How do I choose a robot for a small warehouse?';
const BEST_PROMPT = 'What is the best delivery robot for a hotel?';
const ANSWER_TEXT = 'Start with the weight of your goods. HD Robots compares the common models.';

const GAP_URL = 'https://robots.example.org/best-warehouse-robots';
const GAP_TITLE = 'The best robots for a small warehouse';
const BRIEF_ID = '66666666-6666-4666-8666-666666666666';
const PITCH_SUBJECT = 'A robot comparison for your warehouse list';
const PITCH_BODY = 'Hello, I read your list of warehouse robots. It has no model under 50 kg.';
const RESULT_URL = 'https://robots.example.org/new-page';

function json(data: unknown) {
  return { contentType: 'application/json', body: JSON.stringify({ success: true, data }) };
}

/** The Monday (UTC) of this week, or of a week before it. */
function monday(weeksAgo = 0): string {
  const now = new Date();
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(now.getTime() - (sinceMonday + 7 * weeksAgo) * DAY_MS).toISOString().slice(0, 10);
}

function week(weeksAgo: number, mentionedPct: number): WeekView {
  return {
    weekStart: monday(weeksAgo),
    answers: 240,
    mentionedPct,
    citedPct: 21,
    lowPct: mentionedPct - 6,
    highPct: mentionedPct + 6,
    runDays: 3,
    engines: ENGINES.map((engine) => ({
      engine,
      answers: 60,
      mentionedPct,
      citedPct: 21,
      aioPresentPct: engine === 'aioverview' ? 62 : null,
    })),
    branded: { answers: 48, mentionedPct: 92 },
  };
}

function overview(over: Partial<AiVisibilityOverview> = {}): AiVisibilityOverview {
  const series = [week(3, 22), week(2, 27), week(1, 30), week(0, 34)];
  return {
    state: 'active',
    capacity: 'ok',
    nextCheck: '2026-12-16', // a Wednesday
    latestWeek: series[3],
    series,
    markers: [],
    promptChanges: [monday(1)],
    topSources: [
      { host: 'robots.example.org', count: 80 },
      { host: FIXTURE_DOMAIN, count: 12 },
    ],
    searchConsoleAvailable: true,
    progress: null,
    startLimit: null,
    ...over,
  };
}

const notSetUp = () =>
  overview({
    state: 'not_set_up',
    nextCheck: null,
    latestWeek: null,
    series: [],
    promptChanges: [],
    topSources: [],
  });

function promptRow(n: number, text: string, results: RunResult[]): PromptRow {
  const run = (i: number) => ({
    runId: `5555555${n}-5555-4555-8555-55555555555${i}`,
    runDate: monday(),
    result: results[i],
  });
  return {
    id: `4444444${n}-4444-4444-8444-444444444444`,
    text,
    searchQuery: `query ${n}`,
    group: n === 1 ? 'problem' : 'best',
    branded: false,
    source: 'site_content',
    latest: { chatgpt: run(0), aioverview: run(1), aimode: run(2), gemini: run(3) },
  };
}

const PROFILE_VIEW: ProfileView = {
  brandNames: ['HD Robots'],
  country: 'US',
  language: 'en',
  prompts: [
    promptRow(1, PROBLEM_PROMPT, ['named_cited', 'no_aio', 'not_named', 'failed']),
    promptRow(2, BEST_PROMPT, ['cited', 'named', 'not_named', 'not_named']),
  ],
};

const DRAFT: SetupDraft = {
  brandNames: ['HD Robots', FIXTURE_DOMAIN],
  language: 'en',
  country: 'US',
  prompts: [PROBLEM_PROMPT, BEST_PROMPT].map((text, i) => ({
    text,
    searchQuery: `query ${i + 1}`,
    group: i === 0 ? 'problem' : 'best',
    branded: false,
    source: 'site_content',
  })),
};

/** Playwright asks the newest route first, so a mock of a test goes before these. */
async function mockAiVisibility(page: Page, current: () => AiVisibilityOverview) {
  await page.route(DOMAIN, async (route) => {
    if (route.request().method() !== 'GET') return route.abort();
    const response = await route.fetch();
    const body = await response.json();
    const domain = { ...body.domain, verificationStatus: 'verified' };
    return route.fulfill({ response, json: { ...body, domain } });
  });
  // A call without a mock fails here and never reaches the server.
  await page.route(ANY_AI_VISIBILITY, (route) => route.abort());
  await page.route(OVERVIEW, (route) => route.fulfill(json(current())));
  await page.route(PROMPTS, (route) => route.fulfill(json(PROFILE_VIEW)));
  await page.route(COUNTRIES, (route) => route.fulfill(json(['BG', 'DE', 'US'])));
  await page.route(SETUP_SOURCE, (route) =>
    route.fulfill(
      json({
        kind: 'site_analysis',
        day: '2026-12-12',
        pages: [`https://${FIXTURE_DOMAIN}/`, `https://${FIXTURE_DOMAIN}/pricing`],
      }),
    ),
  );
}

async function openSection(page: Page): Promise<Locator> {
  await openFixtureDomain(page);
  return page.getByRole('region', { name: 'AI visibility', exact: true });
}

test.describe('AI visibility section', () => {
  test.skip(
    !process.env.E2E_ENABLED || !process.env.E2E_STORAGE_STATE,
    'Set E2E_ENABLED=1 and E2E_STORAGE_STATE (a Pro session)',
  );

  test('the setup suggests prompts without Search Console and starts the tracking', async ({
    page,
  }) => {
    let saved: ProfileSaveBody | null = null;
    let setupBody: unknown;
    await mockAiVisibility(page, () =>
      saved
        ? overview({
            latestWeek: null,
            series: [],
            topSources: [],
            progress: { done: 0, total: 4, eta: { kind: 'range', low: 5, high: 10 } },
          })
        : notSetUp(),
    );
    await page.route(SETUP, (route) => {
      setupBody = route.request().postDataJSON();
      return route.fulfill(json(DRAFT));
    });
    await page.route(PROFILE, (route) => {
      saved = route.request().postDataJSON() as ProfileSaveBody;
      return route.fulfill(json({ status: 'active', activated: true }));
    });

    const section = await openSection(page);
    await section.getByRole('button', { name: 'Set up tracking' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(
      'GenReady reads the start of 2 main pages from your site analysis of 12 Dec',
    );
    await dialog.getByText('Show the 2 pages').click();
    await expect(dialog.getByText(`https://${FIXTURE_DOMAIN}/pricing`)).toBeVisible();
    await expect(
      dialog.getByRole('checkbox', { name: 'Use my Search Console queries to suggest prompts' }),
    ).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Suggest prompts' }).click();

    await expect(
      dialog.getByRole('heading', { name: 'Choose the prompts to track' }),
    ).toBeVisible();
    expect(setupBody).toEqual({ useSearchConsole: false });
    await expect(dialog.getByText('2 of 25 prompts')).toBeVisible();
    await expect(dialog.getByText(PROBLEM_PROMPT)).toBeVisible();
    await dialog.getByRole('button', { name: `Delete prompt: ${BEST_PROMPT}` }).click();
    await expect(dialog.getByText('1 of 25 prompts')).toBeVisible();
    await dialog.getByRole('button', { name: 'Next' }).click();
    await expect(dialog.getByRole('heading', { name: 'Choose your brand names' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Next' }).click();
    await expect(dialog.getByRole('heading', { name: 'Choose the country' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Start tracking' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText('Tracking started', { exact: true })).toBeVisible();
    expect(saved).toMatchObject({
      brandNames: DRAFT.brandNames,
      country: 'US',
      prompts: [{ text: PROBLEM_PROMPT }],
    });
    await expect(section).toContainText(
      '0 of 4 answers are in. About 5 to 10 minutes left. You can close this page.',
    );
    await expect(section.getByRole('button', { name: 'Edit prompts' })).toBeVisible();
  });

  test('the active view shows the headline, the engines, the chart and the sources', async ({
    page,
  }) => {
    await mockAiVisibility(page, () => overview());
    const section = await openSection(page);

    await expect(section).toContainText('Next check: Wednesday');
    await expect(section.getByText('Named in 34% of AI answers (28-40%)')).toBeVisible();
    await expect(section.getByText('from 240 answers this week')).toBeVisible();
    await expect(section.getByRole('row', { name: /^Google AI Overview/ }).first()).toContainText(
      'Shown in 62% of searches',
    );
    await expect(section).toContainText('named in 92% of 48 answers');

    const chart = section.getByRole('img', { name: /for 4 weeks\..*named in 34%, cited in 21%/ });
    await expect(chart).toBeVisible();
    await expect(chart.locator('svg.recharts-surface')).toBeVisible();
    await expect(section.getByRole('button', { name: '12 weeks' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(section.getByTestId('aiv-source')).toHaveCount(2);

    // The section comes before the issues of the site, which load later.
    await expect(page.locator('#issues-heading')).toBeAttached();
    const issuesFollow = await page.evaluate(() => {
      const own = document.getElementById('ai-visibility-heading');
      const issues = document.getElementById('issues-heading');
      if (!own || !issues) return null;
      return own.compareDocumentPosition(issues) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    expect(issuesFollow).toBeTruthy();
  });

  test('a result opens the answer with its sources', async ({ page }) => {
    await mockAiVisibility(page, () => overview());
    const [prompt] = PROFILE_VIEW.prompts;
    const answer: AnswerView = {
      runId: prompt.latest.chatgpt!.runId,
      engine: 'chatgpt',
      runDate: monday(),
      prompt: PROBLEM_PROMPT,
      text: ANSWER_TEXT,
      sources: [
        { position: 1, url: `https://${FIXTURE_DOMAIN}/guide`, label: 'Robot guide' },
        { position: 2, url: 'https://robots.example.org/list', label: null },
      ],
    };
    await page.route(ANSWER, (route) =>
      route.request().url().endsWith(answer.runId) ? route.fulfill(json(answer)) : route.abort(),
    );

    const section = await openSection(page);
    const row = section.getByTestId('aiv-prompt').filter({ hasText: PROBLEM_PROMPT });
    await expect(row.getByTestId('aiv-result')).toHaveText([
      'Named and cited',
      'No AI Overview',
      'Not named',
      'Failed',
    ]);
    const result = row.getByRole('button', { name: /^ChatGPT: Named and cited/ });
    await result.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /^ChatGPT, / })).toBeVisible();
    await expect(dialog).toContainText(PROBLEM_PROMPT);
    await expect(dialog).toContainText(ANSWER_TEXT);
    await expect(dialog.getByRole('heading', { name: '2 sources' })).toBeVisible();
    await expect(dialog.getByRole('link', { name: /^Robot guide/ })).toHaveAttribute(
      'href',
      `https://${FIXTURE_DOMAIN}/guide`,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(result).toBeFocused();
  });

  test('the delayed state keeps the numbers and names no next day', async ({ page }) => {
    await mockAiVisibility(page, () => overview({ capacity: 'delayed' }));
    const section = await openSection(page);
    await expect(section.getByText('Next check delayed', { exact: true })).toBeVisible();
    await expect(section).not.toContainText('Next check:');
    await expect(section.getByText('Named in 34% of AI answers (28-40%)')).toBeVisible();
  });

  test('a gap becomes a plan with a pitch, is marked done, and Prove waits', async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    const endsOn = new Date(Date.now() + 28 * DAY_MS).toISOString().slice(0, 10);
    let brief: BriefView | null = null;
    let made: unknown;
    let patched: unknown;

    const gapList = (): GapList => ({
      weekStart: monday(),
      builtAt: new Date().toISOString(),
      briefsLeft: brief ? 3 : 4,
      monthLabel: 'December',
      places: [
        {
          placeKey: GAP_URL,
          kind: 'article',
          rank: 1,
          title: GAP_TITLE,
          host: 'robots.example.org',
          url: GAP_URL,
          answers: 14,
          prompts: [PROBLEM_PROMPT],
          examples: [],
          brief: brief ? { id: brief.id, status: brief.status } : null,
          note: null,
          listen: null,
        },
      ],
      briefs: brief
        ? [
            {
              id: brief.id,
              placeKey: GAP_URL,
              kind: 'article',
              title: GAP_TITLE,
              host: 'robots.example.org',
              status: brief.status,
              createdAt: brief.createdAt,
              doneAt: brief.doneAt,
            },
          ]
        : [],
    });
    const openBrief = (): BriefView => ({
      id: BRIEF_ID,
      placeKey: GAP_URL,
      kind: 'article',
      title: GAP_TITLE,
      prompts: [{ text: PROBLEM_PROMPT, tracked: true }],
      exampleUrls: [],
      content: {
        kind: 'article',
        summary: 'This page ranks robots for small warehouses and does not list yours.',
        whyItMatters: 'AI cites this page for 14 answers and never names your brand.',
        listsNow: ['6 robots from 3 makers'],
        offer: ['A tested comparison with your own data'],
        pitch: { subject: PITCH_SUBJECT, body: PITCH_BODY },
      },
      status: 'open',
      resultUrl: null,
      createdAt: new Date().toISOString(),
      doneAt: null,
      prove: null,
    });

    await mockAiVisibility(page, () => overview());
    await page.route(GAPS, (route) => route.fulfill(json(gapList())));
    await page.route(BRIEFS, (route) => {
      if (route.request().method() !== 'POST') return route.abort();
      made = route.request().postDataJSON();
      brief = openBrief();
      return route.fulfill(json(brief));
    });
    await page.route(BRIEF, (route) => {
      if (!brief) return route.abort();
      if (route.request().method() === 'GET') return route.fulfill(json(brief));
      patched = route.request().postDataJSON();
      brief = {
        ...brief,
        status: 'done',
        resultUrl: RESULT_URL,
        doneAt: new Date().toISOString(),
        prove: {
          doneOn: today,
          endsOn,
          signal1: { state: 'waiting', checkedOn: null, impressions: null, score: null },
          signal2: {
            before: { answers: 40, mentionedPct: 10, citedPct: 5 },
            after: { answers: 0, mentionedPct: null, citedPct: null },
            placeNamesYou: 0,
          },
        },
      };
      return route.fulfill(json(brief));
    });

    const section = await openSection(page);
    await expect(section.getByRole('heading', { name: 'Where to add your site' })).toBeVisible();
    await expect(section).toContainText('4 of 4 plans left in December');
    // The only place is an article, so its tab opens first.
    await expect(section.getByRole('tab', { name: /Ask to be listed/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const row = section.getByRole('tabpanel').locator('ol > li').filter({ hasText: GAP_TITLE });
    await expect(row.getByRole('link', { name: GAP_TITLE })).toHaveAttribute('href', GAP_URL);
    await expect(row).toContainText(PROBLEM_PROMPT);
    await row.getByRole('button', { name: 'Get a pitch email' }).click();

    const dialog = page.getByRole('dialog');
    await expect.poll(() => made).toEqual({ placeKey: GAP_URL });
    await expect(dialog.getByRole('heading', { name: GAP_TITLE })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Pitch email' })).toBeVisible();
    await expect(dialog).toContainText(PITCH_SUBJECT);
    await expect(dialog).toContainText(PITCH_BODY);
    await expect(dialog.getByRole('button', { name: 'Copy the email' })).toBeVisible();

    await dialog.getByRole('button', { name: 'I did it' }).click();
    // An article needs no link.
    await expect(dialog.getByLabel('Link (optional)')).toBeVisible();
    await dialog.getByLabel('Link (optional)').fill(RESULT_URL);
    await dialog.getByRole('button', { name: 'Mark as done' }).click();

    await expect.poll(() => patched).toEqual({ action: 'done', resultUrl: RESULT_URL });
    await expect(dialog.getByRole('heading', { name: 'Did it work?' })).toBeVisible();
    await expect(dialog).toContainText('First check within a week');
    await expect(dialog.getByRole('button', { name: 'I did it' })).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(section).toContainText('3 of 4 plans left in December');
    await expect(row.getByRole('button', { name: 'Open the pitch email' })).toBeVisible();
  });
});
