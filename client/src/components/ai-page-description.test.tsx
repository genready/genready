import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AI_UNAVAILABLE_TEXT, type AiUnavailable } from '@shared/aiStatus';
import { AiPageDescription } from './ai-page-description';

const html = (results: unknown) =>
  renderToStaticMarkup(<AiPageDescription aiPromptResults={results} />);

describe('AiPageDescription', () => {
  it('shows the description', () => {
    const out = html({ page_description: { result: 'A shop for bikes.' } });
    expect(out).toContain('How AI understands your page');
    expect(out).toContain('A shop for bikes.');
  });

  it.each(Object.entries(AI_UNAVAILABLE_TEXT))(
    'says why the text is missing: %s',
    (reason, text) => {
      expect(html({ ai_status: { reason: reason as AiUnavailable } })).toContain(text);
    },
  );

  it('shows the description, not the reason, when both are stored', () => {
    const out = html({
      page_description: { result: 'A shop for bikes.' },
      ai_status: { reason: 'error' },
    });
    expect(out).toContain('A shop for bikes.');
    expect(out).not.toContain(AI_UNAVAILABLE_TEXT.error);
  });

  // Reports from before the status existed, and locked reports (null).
  it.each([
    null,
    undefined,
    {},
    { page_description: { error: 'x' } },
    { ai_status: { reason: 'new' } },
  ])('shows nothing for %j', (results) => {
    expect(html(results)).toBe('');
  });

  // Some errors do not go away: a page that is too large, a retired model.
  it('does not tell the reader to scan again after an error', () => {
    expect(AI_UNAVAILABLE_TEXT.error).toBe('No AI text: the request to the AI provider failed.');
  });

  it('has no em dash in any sentence', () => {
    expect(Object.values(AI_UNAVAILABLE_TEXT).join('')).not.toContain('\u2014');
  });
});
