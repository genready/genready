import { describe, it, expect } from 'vitest';
import { splitHelpSections } from './help-sections';

describe('splitHelpSections', () => {
  it('splits on the three canonical h2 headings', () => {
    const html = [
      '<p>Intro.</p>',
      '<h2>What it measures</h2><p>A.</p>',
      '<h2>Why it matters for AI</h2><p>B.</p>',
      '<h2>How to improve</h2><p>C.</p>',
    ].join('');

    const out = splitHelpSections(html);

    expect(out.lead).toBe('<p>Intro.</p>');
    expect(out.whatItMeasures).toBe('<p>A.</p>');
    expect(out.whyItMattersForAI).toBe('<p>B.</p>');
    expect(out.howToImprove).toBe('<p>C.</p>');
    expect(out.extra).toBe('');
  });

  it('matches h3 as well as h2', () => {
    const out = splitHelpSections('<h3>What it measures</h3><p>A.</p>');
    expect(out.whatItMeasures).toBe('<p>A.</p>');
  });

  it('maps the aliases already used in metric-help content', () => {
    const html = [
      '<h3>What this means for your site</h3><p>A.</p>',
      '<h3>Why this matters</h3><p>B.</p>',
      '<h3>How to fix it</h3><p>C.</p>',
    ].join('');

    const out = splitHelpSections(html);

    expect(out.whatItMeasures).toBe('<p>A.</p>');
    expect(out.whyItMattersForAI).toBe('<p>B.</p>');
    expect(out.howToImprove).toBe('<p>C.</p>');
  });

  it('ignores casing and punctuation when matching headings', () => {
    const out = splitHelpSections('<h2>HOW TO IMPROVE:</h2><p>C.</p>');
    expect(out.howToImprove).toBe('<p>C.</p>');
  });

  it('puts everything before the first canonical heading in lead', () => {
    const html = '<p>Intro.</p><h2>Background</h2><p>X.</p><h2>How to improve</h2><p>C.</p>';

    const out = splitHelpSections(html);

    expect(out.lead).toBe('<p>Intro.</p><h2>Background</h2><p>X.</p>');
    expect(out.howToImprove).toBe('<p>C.</p>');
  });

  it('puts unrecognised sections after the first canonical one in extra, verbatim', () => {
    const html = '<h2>How to improve</h2><p>C.</p><h2>Tip</h2><p>T.</p>';

    const out = splitHelpSections(html);

    expect(out.howToImprove).toBe('<p>C.</p>');
    expect(out.extra).toBe('<h2>Tip</h2><p>T.</p>');
  });

  it('sends a repeated canonical heading to extra rather than overwriting', () => {
    const html = '<h2>How to improve</h2><p>first</p><h2>How to improve</h2><p>second</p>';

    const out = splitHelpSections(html);

    expect(out.howToImprove).toBe('<p>first</p>');
    expect(out.extra).toBe('<h2>How to improve</h2><p>second</p>');
  });

  it('degrades to a verbatim render when no canonical heading is present', () => {
    const html = '<p>Just prose.</p><h2>Something else</h2><p>More.</p>';

    const out = splitHelpSections(html);

    expect(out.lead).toBe(html);
    expect(out.whatItMeasures).toBeNull();
    expect(out.whyItMattersForAI).toBeNull();
    expect(out.howToImprove).toBeNull();
    expect(out.extra).toBe('');
  });

  it('handles an empty string', () => {
    const out = splitHelpSections('');
    expect(out.lead).toBe('');
    expect(out.howToImprove).toBeNull();
  });

  it('re-emits fragments unchanged - no attribute rewriting', () => {
    const html = '<h2>What it measures</h2><p class="x" data-y="1">A &amp; B</p>';
    expect(splitHelpSections(html).whatItMeasures).toBe('<p class="x" data-y="1">A &amp; B</p>');
  });

  it('does not resolve a "constructor" heading through Object.prototype', () => {
    const html = '<h2>Constructor</h2><p>Z.</p><h2>How to improve</h2><p>C.</p>';

    const out = splitHelpSections(html);

    // Without Object.hasOwn, HEADING_ALIASES['constructor'] resolves through
    // the prototype chain to Object.prototype.constructor (truthy, not
    // null), so `heading.slot !== null` treats "Constructor" as if it were
    // itself a canonical heading. That would make it (not "How to improve")
    // the first canonical heading: lead would come out empty and the
    // Constructor heading would be pushed into extra instead of staying in
    // lead untouched.
    expect(out.lead).toBe('<h2>Constructor</h2><p>Z.</p>');
    expect(out.howToImprove).toBe('<p>C.</p>');
    expect(out.extra).toBe('');
  });

  it('leaves a malformed unclosed heading unsectioned rather than dropping its content', () => {
    const html =
      '<h2>Some Notes<h2>What it measures</h2><p>A.</p><h2>Why it matters for AI</h2><p>B.</p>';

    const out = splitHelpSections(html);

    expect(out.whatItMeasures).toBeNull();
    expect(out.whyItMattersForAI).toBe('<p>B.</p>');
    expect(out.lead).toBe('<h2>Some Notes<h2>What it measures</h2><p>A.</p>');
  });
});
