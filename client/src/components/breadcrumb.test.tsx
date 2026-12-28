import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { Breadcrumb } from './breadcrumb';

const render = (items: Parameters<typeof Breadcrumb>[0]['items']) =>
  renderToString(
    <Router ssrPath="/dashboard">
      <Breadcrumb items={items} />
    </Router>,
  );

describe('Breadcrumb', () => {
  const html = render([
    { label: 'Sites', href: '/dashboard/domains' },
    { label: 'example.com', href: '/dashboard/domains/7' },
    { label: 'Pages' },
  ]);
  const rows = html.match(/<li.*?<\/li>/g) ?? [];

  it('links every level but the open page', () => {
    expect(html).toContain('<nav aria-label="Breadcrumb"');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('href="/dashboard/domains"');
    expect(rows[1]).toContain('href="/dashboard/domains/7"');
    expect(rows[2]).not.toContain('<a ');
    expect(rows[2]).toContain('Pages');
  });

  it('shows only the level above on a phone', () => {
    const hidden = rows.map((row) => /^<li class="[^"]*\bhidden\b/.test(row));
    expect(hidden).toEqual([true, false, true]);
  });

  it('is nothing without items', () => {
    expect(render([])).toBe('');
  });
});
