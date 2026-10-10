import { describe, it, expect } from 'vitest';
import { buildAiView } from '../utils/aiView';

const ORIGIN = 'https://genready.ai';

describe('buildAiView', () => {
  it('makes the screenshot URL absolute', () => {
    const v = buildAiView({ screenshotUrl: '/uploads/screenshots/a.png' }, ORIGIN);
    expect(v.screenshotUrl).toBe('https://genready.ai/uploads/screenshots/a.png');
  });
  it('keeps an absolute screenshot URL', () => {
    const v = buildAiView({ screenshotUrl: 'https://cdn.genready.ai/a.png' }, ORIGIN);
    expect(v.screenshotUrl).toBe('https://cdn.genready.ai/a.png');
  });
  it('cuts the markdown at 200,000 characters and says so', () => {
    const v = buildAiView({ markdownContent: 'x'.repeat(200_001) }, ORIGIN);
    expect(v.markdown!.length).toBe(200_000);
    expect(v.markdownTruncated).toBe(true);
  });
  it('does not split a surrogate pair at the cut', () => {
    const md = 'x'.repeat(199_999) + '😀' + 'tail';
    const v = buildAiView({ markdownContent: md }, ORIGIN);
    expect(v.markdown!.length).toBe(199_999);
    expect(JSON.parse(JSON.stringify(v.markdown))).toBe(v.markdown);
    expect(v.markdownTruncated).toBe(true);
  });
  it('reads the JS gap', () => {
    const v = buildAiView(
      {
        deterministicData: {
          jsVisibilityGap: { missingPercent: 62 },
          isJavascriptRendered: true,
          detectedFramework: 'react',
        },
      },
      ORIGIN,
    );
    expect(v.jsGap).toEqual({
      gapPercent: 62,
      isJavascriptRendered: true,
      detectedFramework: 'react',
    });
  });
  it('keeps aiView when empty', () => {
    expect(buildAiView({}, ORIGIN)).toEqual({
      markdown: null,
      markdownTruncated: false,
      screenshotUrl: null,
      jsGap: null,
    });
  });
});
