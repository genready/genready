import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TrafficSwitch, withWho } from './traffic-switch';

describe('TrafficSwitch', () => {
  it('shows which numbers the person sees', () => {
    const people = renderToString(<TrafficSwitch who="people" onChange={() => {}} />);
    expect(people).toMatch(/aria-pressed="true"[^>]*>Real users</);
    expect(people).toMatch(/aria-pressed="false"[^>]*>Everyone</);
    expect(people).toContain('Without our own accounts and browsers, test browsers and crawlers.');

    const all = renderToString(<TrafficSwitch who="all" onChange={() => {}} />);
    expect(all).toMatch(/aria-pressed="true"[^>]*>Everyone</);
    expect(all).toContain('With our own accounts and browsers, test browsers and crawlers.');
  });

  it('adds the choice to an address', () => {
    expect(withWho('/api/x', 'people')).toBe('/api/x?who=people');
    expect(withWho('/api/x?limit=50', 'all')).toBe('/api/x?limit=50&who=all');
  });
});
