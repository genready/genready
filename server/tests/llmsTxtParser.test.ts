import { describe, it, expect } from 'vitest';
import { parseLlmsTxt, evaluateConformance } from '../services/siteChecks/llmsTxtParser';

/**
 * The mock example from the spec (https://llmstxt.org/), verbatim.
 * Used as the reference for "what a conformant file looks like".
 */
const SPEC_MOCK = `# Title

> Optional description goes here

Optional details go here

## Section name

- [Link title](https://link_url): Optional link details

## Optional

- [Link title](https://link_url)
`;

/** Cut-down FastHTML example from the spec, which links to .md versions. */
const FASTHTML = `# FastHTML

> FastHTML is a python library which brings together Starlette, Uvicorn, HTMX, and fastcore's \`FT\` "FastTags" into a library for creating server-rendered hypermedia applications.

Important notes:

- Although parts of its API are inspired by FastAPI, it is *not* compatible with FastAPI syntax
- FastHTML is compatible with JS-native web components and any vanilla JS library

## Docs

- [FastHTML quick start](https://fastht.ml/docs/tutorials/quickstart_for_web_devs.html.md): A brief overview of many FastHTML features
- [HTMX reference](https://github.com/bigskysoftware/htmx/blob/master/www/content/reference.md): Brief description of all HTMX attributes

## Examples

- [Todo list application](https://github.com/AnswerDotAI/fasthtml/blob/main/examples/adv_app.py): Detailed walk-thru of a complete CRUD app

## Optional

- [Starlette full documentation](https://gist.githubusercontent.com/jph00/starlette-sml.md): A subset of the Starlette documentation
`;

describe('parseLlmsTxt', () => {
  it('parses the spec mock example into title, summary, details and sections', () => {
    const doc = parseLlmsTxt(SPEC_MOCK);

    expect(doc.title).toBe('Title');
    expect(doc.summary).toBe('Optional description goes here');
    expect(doc.details).toEqual(['Optional details go here']);
    expect(doc.sections.map((s) => s.name)).toEqual(['Section name', 'Optional']);
    expect(doc.sections[0].links).toEqual([
      { name: 'Link title', url: 'https://link_url', notes: 'Optional link details' },
    ]);
    // Second link has no `: notes` suffix
    expect(doc.sections[1].links[0].notes).toBeNull();
  });

  it('strips a leading byte-order mark before the H1', () => {
    const doc = parseLlmsTxt('﻿# Title\n\n> Summary\n');
    expect(doc.title).toBe('Title');
    expect(doc.summary).toBe('Summary');
  });

  it('joins a multi-line blockquote summary into one string', () => {
    const doc = parseLlmsTxt('# T\n\n> line one\n> line two\n');
    expect(doc.summary).toBe('line one line two');
  });

  it('collects multi-item file lists with and without notes', () => {
    const doc = parseLlmsTxt(FASTHTML);
    expect(doc.title).toBe('FastHTML');
    expect(doc.sections.map((s) => s.name)).toEqual(['Docs', 'Examples', 'Optional']);
    expect(doc.sections[0].links).toHaveLength(2);
    expect(doc.sections[0].links[0].url).toBe(
      'https://fastht.ml/docs/tutorials/quickstart_for_web_devs.html.md',
    );
    expect(doc.sections[0].links[0].notes).toBe('A brief overview of many FastHTML features');
  });

  it('treats the prose bullet list before the first H2 as details, not a file list', () => {
    const doc = parseLlmsTxt(FASTHTML);
    // "Important notes:" plus its two bullets are details, not links
    expect(doc.details.join(' ')).toContain('Important notes');
    expect(doc.sections.every((s) => s.name !== 'Important notes:')).toBe(true);
  });

  it('ignores structure inside fenced code blocks', () => {
    const raw = [
      '# Real title',
      '',
      '> Summary',
      '',
      '```markdown',
      '# Fake title',
      '## Fake section',
      '- [x](https://e.com/x)',
      '```',
      '',
      '## Real section',
      '- [y](https://e.com/y)',
    ].join('\n');
    const doc = parseLlmsTxt(raw);
    expect(doc.title).toBe('Real title');
    expect(doc.sections.map((s) => s.name)).toEqual(['Real section']);
    expect(doc.sections[0].links.map((l) => l.url)).toEqual(['https://e.com/y']);
  });

  it('returns a null title when there is no H1', () => {
    const doc = parseLlmsTxt('## Section\n\n- [a](https://e.com/a)\n');
    expect(doc.title).toBeNull();
    expect(doc.sections).toHaveLength(1);
  });

  it('records non-link lines inside a section as stray lines', () => {
    const doc = parseLlmsTxt('# T\n\n## Docs\n\nhttps://e.com/bare\n- [a](https://e.com/a)\n');
    expect(doc.sections[0].links).toHaveLength(1);
    expect(doc.sections[0].strayLines).toContain('https://e.com/bare');
  });

  it('accepts *, + and - as list markers', () => {
    const doc = parseLlmsTxt(
      '# T\n\n## S\n\n- [a](https://e.com/a)\n* [b](https://e.com/b)\n+ [c](https://e.com/c)\n',
    );
    expect(doc.sections[0].links.map((l) => l.name)).toEqual(['a', 'b', 'c']);
  });
});

describe('evaluateConformance', () => {
  it('rates the spec mock example as conformant', () => {
    const { level, findings } = evaluateConformance(parseLlmsTxt(SPEC_MOCK));
    expect(level).toBe('conformant');
    expect(findings.some((f) => f.severity === 'fail')).toBe(false);
  });

  it('rates the FastHTML example as exemplary', () => {
    // Has a summary, every link is annotated, and links point to .md versions
    const { level } = evaluateConformance(parseLlmsTxt(FASTHTML));
    expect(level).toBe('exemplary');
  });

  it('fails a file with no H1 — the only required section', () => {
    const { level, findings } = evaluateConformance(
      parseLlmsTxt('## Docs\n\n- [a](https://e.com/a.md): notes\n'),
    );
    expect(level).toBe('malformed');
    const h1 = findings.find((f) => f.code === 'missing-h1');
    expect(h1?.severity).toBe('fail');
  });

  it('flags a file with no H2 file lists as malformed', () => {
    const { level, findings } = evaluateConformance(parseLlmsTxt('# T\n\n> Summary\n'));
    expect(level).toBe('malformed');
    expect(findings.map((f) => f.code)).toContain('no-file-lists');
  });

  it('warns when the blockquote summary is missing', () => {
    const { findings } = evaluateConformance(
      parseLlmsTxt('# T\n\n## Docs\n\n- [a](https://e.com/a.md): notes\n'),
    );
    expect(findings.map((f) => f.code)).toContain('missing-summary');
  });

  it('warns about bare URLs that are not markdown list links', () => {
    const { findings } = evaluateConformance(
      parseLlmsTxt('# T\n\n> S\n\n## Docs\n\nhttps://e.com/bare\n- [a](https://e.com/a.md): n\n'),
    );
    expect(findings.map((f) => f.code)).toContain('bare-urls-outside-lists');
  });

  it('warns when links carry no descriptive notes', () => {
    const { findings } = evaluateConformance(
      parseLlmsTxt(
        '# T\n\n> S\n\n## Docs\n\n- [a](https://e.com/a.md)\n- [b](https://e.com/b.md)\n',
      ),
    );
    expect(findings.map((f) => f.code)).toContain('links-missing-notes');
  });

  it('warns when links point at HTML rather than markdown versions', () => {
    const { findings, level } = evaluateConformance(
      parseLlmsTxt(
        '# T\n\n> S\n\n## Docs\n\n- [a](https://e.com/a.html): n\n- [b](https://e.com/b): n\n',
      ),
    );
    expect(findings.map((f) => f.code)).toContain('links-not-markdown');
    expect(level).toBe('conformant'); // structurally fine, just not LLM-optimised
  });

  it('warns about headings below H2, which the spec does not define', () => {
    const { findings } = evaluateConformance(
      parseLlmsTxt('# T\n\n> S\n\n## Docs\n\n### Nested\n\n- [a](https://e.com/a.md): n\n'),
    );
    expect(findings.map((f) => f.code)).toContain('headings-below-h2');
  });

  it('warns when content appears before the H1', () => {
    const { findings } = evaluateConformance(
      parseLlmsTxt('Some preamble\n\n# T\n\n> S\n\n## Docs\n\n- [a](https://e.com/a.md): n\n'),
    );
    expect(findings.map((f) => f.code)).toContain('content-out-of-order');
  });

  it('counts structure for scoring', () => {
    const { structure } = evaluateConformance(parseLlmsTxt(FASTHTML));
    expect(structure.sectionCount).toBe(3); // Docs, Examples, Optional
    expect(structure.linkCount).toBe(4);
    expect(structure.linksWithNotes).toBe(4);
    expect(structure.markdownLinkCount).toBe(3); // the .py example link is not markdown
  });
});

describe('hostile headings (security audit run-3)', () => {
  // A lazy capture before \s*$ backtracked quadratically on a long run of
  // spaces inside the heading line. The file cap is 1 MiB.
  it.each([
    ['H1', `# a${' '.repeat(500_000)}b`],
    ['H2', `# T\n\n## a${' '.repeat(500_000)}b`],
  ])('%s with a long inner space run parses fast', (_level, raw) => {
    const start = performance.now();
    const doc = parseLlmsTxt(raw);
    expect(performance.now() - start).toBeLessThan(500);
    const heading = _level === 'H1' ? doc.title : doc.sections[0]?.name;
    expect(heading?.startsWith('a')).toBe(true);
  });

  it('trims heading text like before', () => {
    const doc = parseLlmsTxt('#   Title  \n\n##  Docs \n- [a](https://a.test/a.md)');
    expect(doc.title).toBe('Title');
    expect(doc.sections[0].name).toBe('Docs');
  });
});
