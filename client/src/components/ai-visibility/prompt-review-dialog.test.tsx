// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { aiVisibilityKeys } from '@/hooks/use-ai-visibility';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '../search-console/test-utils';
import {
  apiFailure,
  BASE,
  COUNTRIES,
  csrf,
  DOMAIN,
  draft,
  field,
  profile,
  promptRow,
  sentBodies,
  setValue,
} from './test-fixtures';

const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { PromptReviewDialog } = await import('./prompt-review-dialog');

const SETUP = `${BASE}/setup`;
const SOURCE = `${BASE}/setup-source`;
const PAGES = ['https://example.com/', 'https://example.com/pricing'];
const analysis = ok({ kind: 'site_analysis', day: '2026-12-12', pages: PAGES });
const PROFILE = `${BASE}/profile`;
const onClose = vi.fn();
const saved: Reply = ok({ status: 'active', activated: true });

interface Options {
  mode?: 'setup' | 'edit';
  searchConsoleAvailable?: boolean;
}
async function show(
  routes: Routes,
  { mode = 'setup', searchConsoleAvailable = false }: Options = {},
) {
  const mock = stubFetch({
    ...csrf,
    [COUNTRIES]: ok(['BG', 'DE', 'US']),
    [PROFILE]: saved,
    [SOURCE]: analysis,
    ...routes,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <PromptReviewDialog
        domainId={DOMAIN}
        hostname="example.com"
        mode={mode}
        onClose={onClose}
        searchConsoleAvailable={searchConsoleAvailable}
      />
    </QueryClientProvider>,
  );
  return { mock, client };
}
const edit = (view = profile(), routes: Routes = {}) =>
  show({ [`${BASE}/prompts`]: ok(view), ...routes }, { mode: 'edit' });
async function suggest(count: number, routes: Routes = {}) {
  const out = await show({ [SETUP]: ok(draft(count)), ...routes });
  await click(buttonByName('Suggest prompts'));
  return out;
}
const title = () => document.querySelector('[role="dialog"] h2')?.textContent;
const steps = () => [...document.querySelectorAll('[aria-label="Setup steps"] li')];
const currentStep = () =>
  document.querySelector('[aria-label="Setup steps"] [aria-current="step"]')?.textContent;
const next = () => click(buttonByName('Next'));
const checkbox = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]');

afterEach(cleanup);

describe('PromptReviewDialog, step 1', () => {
  it('review dialog: the Search Console box starts unticked and its value goes in the setup body', async () => {
    const { mock } = await show({ [SETUP]: ok(draft(3)) }, { searchConsoleAvailable: true });
    expect(checkbox()?.checked).toBe(false);
    await click(checkbox()!);
    await click(buttonByName('Suggest prompts'));
    expect(sentBodies(mock, SETUP)).toEqual([{ useSearchConsole: true }]);
  });

  it('has no Search Console box without a property, and sends false', async () => {
    const { mock } = await suggest(3);
    expect(sentBodies(mock, SETUP)).toEqual([{ useSearchConsole: false }]);
  });

  it('shows the wait state, stays open and takes no second click', async () => {
    const { mock } = await show({});
    let answer: (r: Response) => void = () => undefined;
    mock.mockImplementation(async (input) =>
      String(input).endsWith('/setup')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : new Response(JSON.stringify({ csrfToken: 't', data: [] })),
    );
    const button = buttonByName('Suggest prompts')!;
    await act(async () => {
      button.click();
      button.click();
    });
    await settle();
    expect(pageText()).toContain('This can take up to 2 minutes.');
    expect(button.disabled).toBe(true);
    await click(buttonByName('Close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(pageText()).toContain('Stop waiting?');
    await click(buttonByName('Keep open'));
    await act(async () => answer(new Response(JSON.stringify(ok(draft(18)).body))));
    await settle();
    expect(requestedPaths(mock).filter((p) => p === SETUP)).toHaveLength(1);
    expect(pageText()).toContain('18 of 25 prompts');
  });

  it.each([
    [409, 'SETUP_IN_PROGRESS', 'already writing prompts'],
    [409, 'SCAN_REQUIRED', 'Scan this site first.'],
    [503, 'LLM_UNAVAILABLE', 'not available now'],
    [502, 'DRAFT_FAILED', 'Could not write the prompt suggestions.'],
  ])('%s %s gives a message and a way to try again', async (status, code, text) => {
    const { mock } = await show({ [SETUP]: apiFailure(status, code) });
    await click(buttonByName('Suggest prompts'));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(text);
    expect(sentBodies(mock, SETUP)).toHaveLength(1);
    await click(buttonByName('Try again'));
    expect(sentBodies(mock, SETUP)).toHaveLength(2);
  });

  it('after a failed draft the user adds prompts by hand', async () => {
    const { mock } = await show({ [SETUP]: apiFailure(502, 'DRAFT_FAILED') });
    await click(buttonByName('Suggest prompts'));
    await click(buttonByName('Add prompts by hand'));
    expect(pageText()).toContain('0 of 25 prompts');
    await click(buttonByName('Add prompt'));
    await setValue(field('Prompt'), 'What is a good tool?');
    await next();
    await next();
    await click(buttonByName('Start tracking'));
    expect(sentBodies(mock, PROFILE)).toEqual([
      {
        brandNames: ['example.com'],
        country: 'US',
        language: null,
        prompts: [
          {
            text: 'What is a good tool?',
            searchQuery: 'What is a good tool?',
            group: 'topic',
            source: 'user',
          },
        ],
      },
    ]);
  });
});

describe('PromptReviewDialog, step 1: what GenReady reads', () => {
  it('names the pages of the site analysis, and lists them on request', async () => {
    await show({});
    expect(pageText()).toContain(
      'GenReady reads the start of 2 main pages from your site analysis of 12 Dec',
    );
    const list = document.querySelector('details');
    expect(list?.querySelector('summary')?.textContent).toBe('Show the 2 pages');
    expect([...list!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(PAGES);
  });

  it('without a scan it asks for one, and offers the prompts by hand', async () => {
    await show({ [SOURCE]: ok({ kind: 'none', day: null, pages: [] }) });
    expect(pageText()).toContain('Scan this site first.');
    expect(buttonByName('Suggest prompts')?.disabled).toBe(true);
    await click(buttonByName('Add prompts by hand'));
    expect(pageText()).toContain('0 of 25 prompts');
  });

  it('keeps the suggestions when the source does not load', async () => {
    await show({ [SOURCE]: apiFailure(503, 'SERVICE_UNAVAILABLE') });
    expect(pageText()).toContain('GenReady reads the start of the main pages of your last scan');
    expect(buttonByName('Suggest prompts')?.disabled).toBe(false);
    expect(document.querySelector('details')).toBeNull();
  });
});

describe('PromptReviewDialog, the 3 steps', () => {
  it('the setup goes through the prompts, the brand and the country, then starts', async () => {
    const { mock } = await suggest(4);
    expect(steps().map((li) => li.textContent)).toEqual(['1Prompts', '2Brand', '3Country']);
    expect(currentStep()).toContain('Prompts');
    expect(buttonByName('Start tracking')).toBeUndefined();
    await next();
    expect(title()).toBe('Choose your brand names');
    expect(currentStep()).toContain('Brand');
    expect(field('Brand names')).toBeDefined();
    expect(pageText()).not.toContain('of 25 prompts');
    await next();
    expect(title()).toBe('Choose the country');
    expect(buttonByName('Next')).toBeUndefined();
    await click(buttonByName('Start tracking'));
    const [body] = sentBodies(mock, PROFILE) as [{ prompts: unknown[]; country: string }];
    expect(body.prompts).toHaveLength(4);
    expect(body.country).toBe('BG');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({ title: 'Tracking started' });
  });

  it('goes back, and opens a step from the bar only when the user reached it', async () => {
    await suggest(3);
    expect(buttonByName('Back')).toBeUndefined();
    expect(buttonByName('Country')).toBeUndefined();
    await next();
    await next();
    await click(buttonByName('Back'));
    expect(currentStep()).toContain('Brand');
    await click(buttonByName('Prompts'));
    expect(title()).toBe('Choose the prompts to track');
    await click(buttonByName('Country'));
    expect(title()).toBe('Choose the country');
  });

  it('checks the prompts before it goes on', async () => {
    const { mock } = await suggest(3);
    await click(buttonByName('Add prompt'));
    await next();
    expect(currentStep()).toContain('Prompts');
    expect(pageText()).toContain('Write the prompt.');
    expect(sentBodies(mock, PROFILE)).toEqual([]);
  });

  it('adds a typed brand name when the user goes on', async () => {
    const { mock } = await suggest(3);
    await next();
    await setValue(field('Brand names'), 'Example Ltd');
    await next();
    await click(buttonByName('Start tracking'));
    const [body] = sentBodies(mock, PROFILE) as [{ brandNames: string[] }];
    expect(body.brandNames).toContain('Example Ltd');
  });

  it('the edit opens every step from the bar and saves from each', async () => {
    const { mock } = await edit();
    expect(title()).toBe('Edit the prompts you track');
    await click(buttonByName('Country'));
    expect(field('Country')).toBeDefined();
    expect(buttonByName('Next')).toBeUndefined();
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toHaveLength(1);
  });
});

describe('PromptReviewDialog, step 2', () => {
  it('the setup asks to choose the prompts, and says how often GenReady asks them', async () => {
    await suggest(3);
    const title = document.querySelector('[role="dialog"] h2')?.textContent;
    expect(title).toBe('Choose the prompts to track');
    expect(pageText()).toContain(
      'GenReady asks these prompts in ChatGPT, Gemini, Google AI Mode and Google Search 3 times a week. Edit or delete the ones that do not fit.',
    );
  });

  it('the edit has its own heading', async () => {
    await edit();
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe(
      'Edit the prompts you track',
    );
  });

  it('shows the real number of suggested prompts', async () => {
    await suggest(18);
    expect(pageText()).toContain('18 of 25 prompts');
  });

  it('review dialog blocks a 26th prompt', async () => {
    await suggest(24);
    expect(buttonByName('Add prompt')?.disabled).toBe(false);
    await click(buttonByName('Add prompt'));
    expect(pageText()).toContain('25 of 25 prompts');
    expect(buttonByName('Add prompt')?.disabled).toBe(true);
  });

  it('a saved prompt keeps its id, and a changed group is saved', async () => {
    const { mock } = await edit();
    await click(buttonByName('Edit prompt: How do I check page 1?'));
    await setValue(field('Group'), 'best');
    await click(buttonByName('Save prompts'));
    const [body] = sentBodies(mock, PROFILE) as [{ prompts: Record<string, string>[] }];
    const [one, two] = [promptRow(1), promptRow(2)];
    expect(body.prompts[0]).toEqual({
      id: one.id,
      text: one.text,
      searchQuery: one.searchQuery,
      group: 'best',
      source: 'site_content',
    });
    expect(body.prompts[1]).toMatchObject({ id: two.id, group: 'problem' });
  });

  it('a prompt with new words becomes the prompt of the user, and a deleted one is gone', async () => {
    const { mock } = await edit();
    await click(buttonByName('Edit prompt: How do I check page 1?'));
    await setValue(field('Prompt'), 'New words?');
    await click(buttonByName('Delete prompt: How do I check page 2?'));
    await click(buttonByName('Save prompts'));
    const [body] = sentBodies(mock, PROFILE) as [{ prompts: Record<string, string>[] }];
    expect(body.prompts).toHaveLength(1);
    expect(body.prompts[0]).toMatchObject({ text: 'New words?', source: 'user' });
  });

  it('marks an empty prompt and sends nothing', async () => {
    const { mock } = await edit();
    await click(buttonByName('Add prompt'));
    await click(buttonByName('Save prompts'));
    const input = field('Prompt');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Write the prompt.',
    );
    expect(sentBodies(mock, PROFILE)).toEqual([]);
  });

  it('marks a prompt that is in the list already, and saves after the change', async () => {
    const { mock } = await edit();
    await click(buttonByName('Add prompt'));
    await setValue(field('Prompt'), '  how do I CHECK page 1? ');
    await click(buttonByName('Save prompts'));
    const input = field('Prompt');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'This prompt is in the list already.',
    );
    expect(sentBodies(mock, PROFILE)).toEqual([]);
    await setValue(input, 'Another question?');
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toHaveLength(1);
  });

  it('a double click saves once, and a failed save can be sent again', async () => {
    const { mock } = await edit(profile(), { [PROFILE]: apiFailure(500, 'INTERNAL') });
    const button = buttonByName('Save prompts');
    await act(async () => {
      button?.click();
      button?.click();
    });
    await settle();
    expect(sentBodies(mock, PROFILE)).toHaveLength(1);
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toHaveLength(2);
  });

  it('adds and removes brand names, and refuses a short one', async () => {
    const { mock } = await edit();
    await click(buttonByName('Brand'));
    await setValue(field('Brand names'), 'x');
    await click(buttonByName('Add name'));
    expect(pageText()).toContain('Write at least 2 characters.');
    await setValue(field('Brand names'), 'Example Ltd');
    await click(buttonByName('Add name'));
    await click(buttonByName('Remove Example'));
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toMatchObject([{ brandNames: ['Example Ltd'] }]);
  });

  it('a name that is typed but not added is saved too', async () => {
    const { mock } = await edit();
    await click(buttonByName('Brand'));
    await setValue(field('Brand names'), 'Example Ltd');
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toMatchObject([{ brandNames: ['Example', 'Example Ltd'] }]);
  });

  it.each([
    ['TOO_MANY_BRANDED', 'At most 5 prompts can contain a brand name.'],
    ['INVALID_COUNTRY', 'Not every AI engine supports this country.'],
  ])('%s shows in the dialog and keeps the edits', async (code, text) => {
    await edit(profile(), { [PROFILE]: apiFailure(400, code) });
    await click(buttonByName('Edit prompt: How do I check page 1?'));
    await setValue(field('Prompt'), 'Is Example good?');
    await click(buttonByName('Save prompts'));
    expect(pageText()).toContain(text);
    expect(onClose).not.toHaveBeenCalled();
    if (code === 'INVALID_COUNTRY') {
      expect(currentStep()).toContain('Country');
      expect(field('Country').getAttribute('aria-invalid')).toBe('true');
      await click(buttonByName('Prompts'));
    }
    expect(field('Prompt').value).toBe('Is Example good?');
  });

  it('keeps the current country when the list cannot be loaded', async () => {
    const { mock } = await edit(profile(), { [COUNTRIES]: apiFailure(503, 'SERVICE_UNAVAILABLE') });
    await click(buttonByName('Country'));
    const select = field('Country') as unknown as HTMLSelectElement;
    expect(select.value).toBe('BG');
    expect([...select.options].map((o) => o.value)).toEqual(['BG', 'US']);
    await click(buttonByName('Save prompts'));
    expect(sentBodies(mock, PROFILE)).toMatchObject([{ country: 'BG' }]);
  });

  it('a refetch in the background does not change the open form', async () => {
    const { client } = await edit();
    await click(buttonByName('Edit prompt: How do I check page 1?'));
    await setValue(field('Prompt'), 'My unsaved words');
    await act(async () => {
      client.setQueryData(aiVisibilityKeys.profile(DOMAIN), profile([promptRow(7)]));
    });
    await settle();
    expect(field('Prompt').value).toBe('My unsaved words');
    expect(pageText()).not.toContain('page 7');
  });

  it('asks before it closes with unsaved edits, and only then', async () => {
    await edit();
    await click(buttonByName('Delete prompt: How do I check page 2?'));
    await click(buttonByName('Cancel'));
    expect(pageText()).toContain('Close without saving?');
    expect(onClose).not.toHaveBeenCalled();
    await click(buttonByName('Keep open'));
    expect(pageText()).not.toContain('Close without saving?');
    cleanup();
    await edit();
    await click(buttonByName('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers a retry when the saved prompts do not load', async () => {
    await show({ [`${BASE}/prompts`]: apiFailure(503, 'SERVICE_UNAVAILABLE') }, { mode: 'edit' });
    expect(pageText()).toContain('Could not load AI visibility.');
    expect(buttonByName('Try again')).toBeDefined();
  });
});
