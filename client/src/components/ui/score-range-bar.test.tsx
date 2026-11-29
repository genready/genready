import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ScoreRangeBar } from './score-range-bar';

const segments = [
  { size: 0.1, color: 'red' as const, label: '0' },
  { size: 0.2, color: 'amber' as const, label: '1-2' },
  { size: 0.7, color: 'green' as const, label: '≥3' },
];

function render(currentValue: number) {
  return renderToString(
    <ScoreRangeBar
      currentValue={currentValue}
      markerLabel="0 source links"
      segments={segments}
      min={0}
      max={10}
    />,
  );
}

/** The inline style of the element that carries the given data-part. */
function styleOf(html: string, part: string): string {
  const tag = html.match(new RegExp(`<[^>]*data-part="${part}"[^>]*>`))?.[0] ?? '';
  return tag.match(/style="([^"]*)"/)?.[1] ?? '';
}

describe('ScoreRangeBar', () => {
  // A label centered on a marker at the very start of the bar sticks out to the
  // left of the card. The label must stay inside the bar's width at both ends.
  it('starts the label at the left edge of the bar when the value is the minimum', () => {
    const style = styleOf(render(0), 'marker-label');
    expect(style).toContain('left:0%');
    expect(style).toContain('translateX(-0%)');
  });

  it('ends the label at the right edge of the bar when the value is the maximum', () => {
    const style = styleOf(render(10), 'marker-label');
    expect(style).toContain('left:100%');
    expect(style).toContain('translateX(-100%)');
  });

  it('centers the label on the marker in the middle of the bar', () => {
    const style = styleOf(render(5), 'marker-label');
    expect(style).toContain('left:50%');
    expect(style).toContain('translateX(-50%)');
  });

  it('keeps a value outside the scale inside the bar', () => {
    expect(styleOf(render(-4), 'marker-label')).toContain('left:0%');
    expect(styleOf(render(25), 'marker-label')).toContain('left:100%');
  });

  // The pointer still marks the exact value, a little inside the rounded ends.
  it('keeps the pointer centered on the value', () => {
    const style = styleOf(render(0), 'marker-pointer');
    expect(style).toContain('left:1%');
    expect(style).toContain('translateX(-50%)');
  });
});
