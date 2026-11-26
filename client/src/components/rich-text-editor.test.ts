import { describe, it, expect } from 'vitest';
import { tagsLost } from './rich-text-editor';

describe('tagsLost', () => {
  // The editor has no table or div node. On 2026-11-25 it dropped tables from
  // 35 and divs from 52 of the 79 live articles.
  it('names the tags the editor output has fewer of', () => {
    const before =
      '<div class="tip"><p>Tip</p></div><table><tbody><tr><td>1</td></tr></tbody></table><p>x</p>';
    const after = '<p>Tip</p><p>1</p><p>x</p>';
    expect(tagsLost(before, after)).toEqual(['div', 'table', 'tbody', 'tr', 'td']);
  });

  it('ignores markup the editor only rewrites', () => {
    expect(tagsLost('<p>a <strong>b</strong></p>', '<p>a <strong>b</strong></p>')).toEqual([]);
    expect(tagsLost('', '<p></p>')).toEqual([]);
  });
});
