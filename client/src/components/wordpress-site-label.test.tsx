import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { WordPressBadge, WordPressSubtitle } from './wordpress-site-label';
import { formatRelativeTime } from '@/lib/relative-time';

const wp = {
  connectedVia: 'wordpress',
  pluginVersion: '1.0.0',
  lastSeenAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
};
const render = (d: typeof wp | { connectedVia: null; pluginVersion: null; lastSeenAt: null }) =>
  renderToString(
    <>
      <WordPressBadge connectedVia={d.connectedVia} />
      <WordPressSubtitle {...d} />
    </>,
  );

describe('WordPress site label', () => {
  it('shows the badge, version and last seen for a WordPress site', () => {
    const html = render(wp);
    expect(html).toContain('WordPress');
    expect(html).toContain('Plugin 1.0.0 · last seen 3 days ago');
  });

  it('renders nothing for a site not connected through WordPress', () => {
    expect(render({ connectedVia: null, pluginVersion: null, lastSeenAt: null })).toBe('');
  });

  it('formats relative times', () => {
    const now = Date.parse('2026-10-10T12:00:00Z');
    expect(formatRelativeTime('2026-10-10T11:59:50Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-10-10T11:00:00Z', now)).toBe('1 hour ago');
    expect(formatRelativeTime('nope', now)).toBe('');
    expect(formatRelativeTime(null, now)).toBe('');
  });
});
