import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ApiKeySiteLimit } from './api-key-site-limit';

const SITES = [
  { id: 'a', hostname: 'example.com' },
  { id: 'b', hostname: 'shop.example.org' },
];

const render = (siteId: string, sites = SITES) =>
  renderToString(
    <ApiKeySiteLimit sites={sites} siteId={siteId} onSiteChange={() => {}}>
      <div>SCOPE-CHECKBOXES</div>
    </ApiKeySiteLimit>,
  );

describe('ApiKeySiteLimit', () => {
  it('lists the sites and keeps the scopes when none is chosen', () => {
    const html = render('');
    expect(html).toContain('Limit to one site');
    expect(html).toContain('example.com');
    expect(html).toContain('shop.example.org');
    expect(html).toContain('SCOPE-CHECKBOXES');
  });

  it('hides the scopes and names the site once one is chosen', () => {
    const html = render('b');
    expect(html).not.toContain('SCOPE-CHECKBOXES');
    expect(html).toContain('This key can only read and change shop.example.org.');
    expect(html).toContain('GenReady WordPress');
  });

  it('shows no select and keeps the scopes when the account has no sites', () => {
    const html = render('', []);
    expect(html).not.toContain('Limit to one site');
    expect(html).toContain('SCOPE-CHECKBOXES');
  });
});
