import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement as h } from 'react';
import { SortedMetrics, CollapsibleMetric, byWorstFirst } from './collapsible-metric';
import { bySeverity } from './severity-badge';

/** Reads the rendered order of the named rows out of the markup. */
function renderedOrder(html: string, names: string[]): string[] {
  return names
    .map((name) => ({ name, at: html.indexOf(name) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.name);
}

const row = (status: 'pass' | 'average' | 'fail', name: string) =>
  h(CollapsibleMetric as any, { key: name, status, name }, h('p', null, 'body'));

describe('SortedMetrics', () => {
  it('puts failures first, then warnings, then passes', () => {
    const html = renderToString(
      h(SortedMetrics, null, [
        row('pass', 'AlphaPass'),
        row('average', 'BravoWarn'),
        row('fail', 'CharlieFail'),
        row('pass', 'DeltaPass'),
        row('fail', 'EchoFail'),
      ]),
    );

    expect(
      renderedOrder(html, ['AlphaPass', 'BravoWarn', 'CharlieFail', 'DeltaPass', 'EchoFail']),
    ).toEqual(['CharlieFail', 'EchoFail', 'BravoWarn', 'AlphaPass', 'DeltaPass']);
  });

  it('is stable, so authored order still decides ties within a status', () => {
    const html = renderToString(
      h(SortedMetrics, null, [row('fail', 'First'), row('fail', 'Second'), row('fail', 'Third')]),
    );

    expect(renderedOrder(html, ['First', 'Second', 'Third'])).toEqual(['First', 'Second', 'Third']);
  });

  it('drops the falsy children that conditional rows leave behind', () => {
    const html = renderToString(
      h(SortedMetrics, null, [false, row('fail', 'OnlyRow'), null, undefined]),
    );

    expect(html).toContain('OnlyRow');
  });
});

describe('byWorstFirst', () => {
  it('orders fail before average before pass', () => {
    const sorted = [
      { status: 'pass' as const },
      { status: 'fail' as const },
      { status: 'average' as const },
    ]
      .sort(byWorstFirst)
      .map((s) => s.status);

    expect(sorted).toEqual(['fail', 'average', 'pass']);
  });
});

describe('bySeverity', () => {
  it('orders critical, high, medium, low', () => {
    const sorted = [
      { severity: 'low' as const },
      { severity: 'high' as const },
      { severity: 'low' as const },
      { severity: 'critical' as const },
      { severity: 'medium' as const },
    ]
      .sort(bySeverity)
      .map((s) => s.severity);

    expect(sorted).toEqual(['critical', 'high', 'medium', 'low', 'low']);
  });
});

describe('an open row in print', () => {
  const html = (defaultOpen: boolean) =>
    renderToString(
      h(CollapsibleMetric, { status: 'pass', name: 'Row', defaultOpen, children: 'body' }),
    );

  // In a hidden tab the row measures no height, and print would cut it.
  it('has its full height, whatever it measured', () => {
    expect(html(true)).toContain('print:!max-h-none');
  });

  it('stays closed when it is closed', () => {
    expect(html(false)).not.toContain('print:!max-h-none');
  });
});
