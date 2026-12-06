import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MARKETING_CONSENT_TEXT } from '@shared/marketingConsent';
import { MarketingConsentCheckbox } from './marketing-consent-checkbox';

describe('MarketingConsentCheckbox', () => {
  const html = renderToString(
    <MarketingConsentCheckbox id="consent-test" checked={false} onCheckedChange={() => {}} />,
  ).replace(/<!-- -->/g, '');

  it('shows the exact consent sentence', () => {
    expect(html).toContain(MARKETING_CONSENT_TEXT);
  });

  it('is unchecked when the value is false', () => {
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
  });

  it('is checked when the value is true', () => {
    const checked = renderToString(
      <MarketingConsentCheckbox id="consent-test" checked onCheckedChange={() => {}} />,
    );
    expect(checked).toContain('checked=""');
  });

  it('links the label to the input', () => {
    expect(html).toContain('id="consent-test"');
    expect(html).toContain('for="consent-test"');
  });
});
