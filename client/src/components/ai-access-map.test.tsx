import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AiAccessMap } from './ai-access-map';

describe('AiAccessMap for a check that did not complete', () => {
  it('still names the pages that a firewall blocks', () => {
    const html = renderToStaticMarkup(
      <AiAccessMap check={{ status: 'error', firewallBlockedPages: 3 }} />,
    );
    expect(html).toContain('3 pages');
    expect(html).toContain('A firewall blocked AI crawlers');
    expect(html).toContain('could not be completed');
    expect(html).not.toContain('allows every AI crawler');
  });

  it('says nothing about a firewall when there is no count', () => {
    const html = renderToStaticMarkup(<AiAccessMap check={{ status: 'error' }} />);
    expect(html).toContain('could not be completed');
    expect(html).not.toContain('firewall blocked');
  });
});
