// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  settle,
  stubFetch,
} from '../search-console/test-utils';
import {
  BASE,
  BRIEF_ID,
  briefView,
  csrf,
  DOMAIN,
  gapPlace,
  listenThreadContent,
  ownSiteContent,
  platformContent,
  sentBodies,
} from './test-fixtures';
import type { BriefView } from '@shared/aiGapTypes';
import { planPrompt, type PlanSite } from '@shared/planText';
import { COPY } from '@/lib/ai-visibility';

const { BriefDialog } = await import('./brief-dialog');
const { planFileName } = await import('./plan-handoff');

const BRIEF = `${BASE}/briefs/${BRIEF_ID}`;
const EVENTS = '/api/events';
const SITE: PlanSite = { hostname: 'hdrobots.com', brandNames: ['HD Robots'] };

/** `null` means a caller that gives no site, as the client portal of an agency. */
async function show(view: BriefView, site: PlanSite | null = SITE) {
  const mock = stubFetch({ ...csrf, [BRIEF]: ok(view), [EVENTS]: ok({}) });
  await render(
    <BriefDialog
      domainId={DOMAIN}
      briefId={BRIEF_ID}
      place={gapPlace()}
      site={site ?? undefined}
      onClose={vi.fn()}
    />,
  );
  return mock;
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

/** jsdom has no Blob.text(). */
const textOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

/** The events of the hand-off that the page sent. */
const handoffs = (mock: Parameters<typeof sentBodies>[0]) =>
  (sentBodies(mock, EVENTS) as { event: string; data: unknown }[])
    .filter((body) => body.event === 'plan_handoff')
    .map((body) => body.data);

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});

describe('the hand-off of a plan', () => {
  it('copies the prompt in the click, says so, and counts it', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    const view = briefView();
    const mock = await show(view);
    expect(pageText()).toContain(COPY.handoffHeading);

    await click(buttonByName(COPY.copyPrompt));
    await settle();

    expect(writeText).toHaveBeenCalledWith(planPrompt(view, SITE));
    expect(document.querySelector('[role="status"]')?.textContent).toContain(COPY.promptCopied);
    expect(handoffs(mock)).toEqual([{ domainId: DOMAIN, kind: 'article', action: 'copy_prompt' }]);
  });

  it('a refused clipboard shows how to go on and counts nothing', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    const mock = await show(briefView());

    await click(buttonByName(COPY.copyPrompt));
    await settle();

    expect(document.querySelector('[role="alert"]')?.textContent).toContain(COPY.copyFailed);
    expect(pageText()).not.toContain(COPY.promptCopied);
    expect(handoffs(mock)).toEqual([]);
    expect(buttonByName(COPY.downloadPlan)).toBeTruthy();
  });

  it('downloads the same text as a .md file and counts it', async () => {
    const blobs: Blob[] = [];
    const names: string[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:plan';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const view = briefView();
    const mock = await show(view);

    await click(buttonByName(COPY.downloadPlan));
    await settle();

    expect(await textOf(blobs[0])).toBe(planPrompt(view, SITE));
    expect(blobs[0].type).toBe('text/markdown;charset=utf-8');
    expect(names[0]).toMatch(/^genready-plan-hdrobots\.com-\d{4}-\d{2}-\d{2}\.md$/);
    expect(handoffs(mock)).toEqual([{ domainId: DOMAIN, kind: 'article', action: 'download' }]);
  });

  it.each([
    ['platform', platformContent],
    ['own_site', ownSiteContent],
    ['listen_thread', listenThreadContent],
  ] as const)('shows the two buttons for a plan of the kind %s', async (kind, content) => {
    await show(briefView({ kind, content }));
    expect(buttonByName(COPY.copyPrompt)).toBeTruthy();
    expect(buttonByName(COPY.downloadPlan)).toBeTruthy();
  });

  it.each(['open', 'done', 'closed'] as const)(
    'shows the two buttons for a plan that is %s',
    async (status) => {
      await show(briefView({ status }));
      expect(buttonByName(COPY.copyPrompt)).toBeTruthy();
      expect(buttonByName(COPY.downloadPlan)).toBeTruthy();
    },
  );

  it('shows no hand-off without the facts of the site', async () => {
    await show(briefView(), null);
    expect(pageText()).toContain('A list of tools by Zapier.');
    expect(pageText()).not.toContain(COPY.handoffHeading);
    expect(buttonByName(COPY.copyPrompt)).toBeUndefined();
    expect(buttonByName(COPY.downloadPlan)).toBeUndefined();
  });
});

describe('planFileName', () => {
  const day = new Date('2027-01-02T10:00:00Z');

  it('has the host of the site and the day', () => {
    expect(planFileName('Example.com', day)).toBe('genready-plan-example.com-2027-01-02.md');
  });

  it('keeps only letters, digits, dots and hyphens of the host', () => {
    expect(planFileName('a/b c', day)).toBe('genready-plan-a-b-c-2027-01-02.md');
    expect(planFileName('../../etc', day)).toBe('genready-plan-..-..-etc-2027-01-02.md');
  });
});
