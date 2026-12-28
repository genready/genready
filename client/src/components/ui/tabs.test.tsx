import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './tabs';

/**
 * Tabs renders every panel into the DOM - unlike @radix-ui/react-tabs, which
 * only mounts the active one - so non-JS crawlers see every tab's content on
 * SSR'd pages (see the comment at the top of tabs.tsx, and the /docs/api and
 * /docs/mcp routes that motivated the rewrite). vitest runs with
 * environment: 'node', so renderToString here is the same code path the
 * real SSR route uses - no window, no DOM, nothing that only exists in a
 * browser.
 */

function renderSample(defaultValue = 'claude') {
  return renderToString(
    <Tabs defaultValue={defaultValue}>
      <TabsList>
        <TabsTrigger value="claude">Claude Desktop</TabsTrigger>
        <TabsTrigger value="cursor">Cursor</TabsTrigger>
      </TabsList>
      <TabsContent value="claude">Claude install steps</TabsContent>
      <TabsContent value="cursor">Cursor install steps</TabsContent>
    </Tabs>,
  );
}

/** The markup for the single <input> whose value attribute matches. */
function radioMarkup(html: string, value: string): string {
  const chunk = html.split('<input').find((part) => part.includes(`value="${value}"`));
  if (!chunk) throw new Error(`no radio found for value="${value}" in: ${html}`);
  return chunk.split('/>')[0];
}

/**
 * Every rendered <input>'s name attribute. Scoped to actual <input> tags
 * (not a generic /name=".../ scan) because each panel's own <style> also
 * contains a `name="..."` inside its CSS selector text, which would
 * otherwise double-count every group.
 */
function radioNames(html: string): string[] {
  return html
    .split('<input')
    .slice(1)
    .map((chunk) => chunk.match(/name="([^"]+)"/)?.[1])
    .filter((name): name is string => Boolean(name));
}

describe('Tabs: crawler visibility', () => {
  it('renders every panel content, not just the default tab', () => {
    const html = renderSample('claude');
    expect(html).toContain('Claude install steps');
    expect(html).toContain('Cursor install steps');
  });

  it('keeps rendering every panel regardless of which tab is the default', () => {
    const html = renderSample('cursor');
    expect(html).toContain('Claude install steps');
    expect(html).toContain('Cursor install steps');
  });
});

describe('Tabs: per-panel <style> is not HTML-escaped', () => {
  it('emits literal quotes in the CSS selector, not &quot; entities', () => {
    // A JSX text child would come out HTML-escaped (&quot;), which is
    // invalid CSS a browser silently drops - the exact bug this component's
    // dangerouslySetInnerHTML (see tabs.tsx) exists to avoid. Regressing to
    // a plain text child must fail this test.
    const html = renderSample();
    expect(html).not.toContain('&quot;');
    expect(html).toMatch(/html:has\(input\[name="[^"]+"\]\[value="claude"\]:checked\)/);
    expect(html).toMatch(/html:has\(input\[name="[^"]+"\]\[value="cursor"\]:checked\)/);
  });

  it("scopes each panel's visibility rule to that panel's own data-tabs-panel key", () => {
    const html = renderSample();
    const [, name] = html.match(/name="([^"]+)"/) ?? [];
    expect(name).toBeTruthy();
    expect(html).toContain(`[data-tabs-panel="${name}::claude"]{display:block}`);
    expect(html).toContain(`[data-tabs-panel="${name}::cursor"]{display:block}`);
    expect(html).toContain(`data-tabs-panel="${name}::claude"`);
    expect(html).toContain(`data-tabs-panel="${name}::cursor"`);
  });
});

describe('Tabs: default selection', () => {
  it('checks only the radio matching defaultValue', () => {
    const html = renderSample('cursor');
    expect(radioMarkup(html, 'cursor')).toContain('checked=""');
    expect(radioMarkup(html, 'claude')).not.toContain('checked=""');
  });

  it('flips which radio is checked when defaultValue changes', () => {
    const html = renderSample('claude');
    expect(radioMarkup(html, 'claude')).toContain('checked=""');
    expect(radioMarkup(html, 'cursor')).not.toContain('checked=""');
  });
});

describe('Tabs: the page decides which tab is open', () => {
  const controlled = (value: string) =>
    renderToString(
      <Tabs value={value} onValueChange={() => {}}>
        <TabsTrigger value="a">A</TabsTrigger>
        <TabsTrigger value="b">B</TabsTrigger>
        <TabsContent value="a">panel A</TabsContent>
        <TabsContent value="b">panel B</TabsContent>
      </Tabs>,
    );

  it('checks the radio of `value`', () => {
    expect(radioMarkup(controlled('b'), 'b')).toContain('checked=""');
    expect(radioMarkup(controlled('b'), 'a')).not.toContain('checked=""');
    expect(radioMarkup(controlled('a'), 'a')).toContain('checked=""');
  });

  it('keeps every panel in the page', () => {
    expect(controlled('b')).toContain('panel A');
    expect(controlled('b')).toContain('panel B');
  });
});

describe('Tabs: independent instances do not collide', () => {
  it('gives two sibling <Tabs> distinct radio group names', () => {
    const html = renderToString(
      <div>
        <Tabs defaultValue="a">
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsContent value="a">first group panel</TabsContent>
        </Tabs>
        <Tabs defaultValue="a">
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsContent value="a">second group panel</TabsContent>
        </Tabs>
      </div>,
    );
    const names = radioNames(html);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
  });
});

describe('Tabs: nesting and structure', () => {
  it('does not require TabsContent to be a direct child of Tabs', () => {
    // admin.tsx wraps TabsContent in extra divs; content-view-tabs.tsx
    // wraps TabsList too. Both must keep resolving the same context.
    const html = renderToString(
      <Tabs defaultValue="a">
        <div className="wrapper">
          <TabsList>
            <TabsTrigger value="a">A</TabsTrigger>
          </TabsList>
        </div>
        <div className="wrapper">
          <TabsContent value="a">nested panel content</TabsContent>
        </div>
      </Tabs>,
    );
    expect(html).toContain('nested panel content');
  });

  it('supports a <Tabs> nested inside another <Tabs> without cross-triggering', () => {
    const html = renderToString(
      <Tabs defaultValue="outer-a">
        <TabsTrigger value="outer-a">Outer A</TabsTrigger>
        <TabsContent value="outer-a">
          <Tabs defaultValue="inner-b">
            <TabsTrigger value="inner-a">Inner A</TabsTrigger>
            <TabsTrigger value="inner-b">Inner B</TabsTrigger>
            <TabsContent value="inner-a">inner panel A</TabsContent>
            <TabsContent value="inner-b">inner panel B</TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>,
    );
    expect(html).toContain('inner panel A');
    expect(html).toContain('inner panel B');
    // 3 radios total (outer-a, inner-a, inner-b): the two inner triggers
    // share the inner <Tabs>' group name, and that name differs from the
    // outer <Tabs>' group name - otherwise checking "Inner A" would also
    // check the outer group's single radio.
    const [outerName, innerNameA, innerNameB] = radioNames(html);
    expect(innerNameA).toBe(innerNameB);
    expect(outerName).not.toBe(innerNameA);
  });
});

describe('Tabs: usage outside a <Tabs> provider', () => {
  it('throws a clear error from TabsTrigger', () => {
    expect(() => renderToString(<TabsTrigger value="x">X</TabsTrigger>)).toThrow(
      '<TabsTrigger> must be rendered inside <Tabs>',
    );
  });

  it('throws a clear error from TabsContent', () => {
    expect(() => renderToString(<TabsContent value="x">X</TabsContent>)).toThrow(
      '<TabsContent> must be rendered inside <Tabs>',
    );
  });
});

describe('Tabs: className merging', () => {
  it('appends a custom className on TabsTrigger alongside the built-in classes', () => {
    const html = renderToString(
      <Tabs defaultValue="a">
        <TabsTrigger value="a" className="my-custom-trigger">
          A
        </TabsTrigger>
        <TabsContent value="a">panel</TabsContent>
      </Tabs>,
    );
    expect(html).toContain('my-custom-trigger');
    expect(html).toContain('tabs-trigger');
  });
});
