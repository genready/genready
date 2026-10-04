import { describe, it, expect } from 'vitest';
import {
  evaluateMarkdownResponse,
  varyIncludesAccept,
  type EvaluateInput,
} from '../services/agentChecks/markdownForAgents';

const MD = '# Pricing\n\nOur plans start at $9 per month. Every plan includes the full report.\n';

const input = (over: Partial<EvaluateInput> = {}): EvaluateInput => ({
  status: 200,
  contentType: 'text/markdown; charset=utf-8',
  vary: 'Accept',
  body: MD,
  htmlBytes: 1000,
  checkVary: true,
  ...over,
});

describe('evaluateMarkdownResponse', () => {
  it('passes real markdown with the right header', () => {
    const r = evaluateMarkdownResponse(input());
    expect(r).toMatchObject({ pass: true, reason: null, warnings: [] });
    expect(r.markdownBytes).toBe(Buffer.byteLength(MD));
    expect(r.savingsPct).toBe(Math.round((1 - Buffer.byteLength(MD) / 1000) * 100));
    expect(r.preview).toContain('# Pricing');
  });

  it.each([
    ['http_error', { status: 406 }],
    ['html_returned', { contentType: 'text/html; charset=utf-8', body: '<html></html>' }],
    ['wrong_content_type', { contentType: 'text/plain' }],
    ['wrong_content_type', { contentType: 'text/x-markdown' }],
    ['wrong_content_type', { contentType: null }],
    ['html_labelled_markdown', { body: '<!DOCTYPE html><html><body>x</body></html>' }],
    ['html_labelled_markdown', { body: '﻿  \n <html lang="en">' + 'x'.repeat(80) }],
    ['html_labelled_markdown', { body: '<body>' + 'x'.repeat(80) }],
    ['empty_body', { body: '   ' }],
  ] as const)('fails with %s', (reason, over) => {
    const r = evaluateMarkdownResponse(input(over as Partial<EvaluateInput>));
    expect(r.pass).toBe(false);
    expect(r.reason).toBe(reason);
    expect(r.warnings).toEqual([]);
  });

  it('checks the status before the content type', () => {
    expect(evaluateMarkdownResponse(input({ status: 500, contentType: 'text/html' })).reason).toBe(
      'http_error',
    );
  });

  it('needs 50 non-whitespace characters', () => {
    expect(evaluateMarkdownResponse(input({ body: 'a'.repeat(49) + '\n\n  ' })).reason).toBe(
      'empty_body',
    );
    expect(evaluateMarkdownResponse(input({ body: 'a'.repeat(50) })).pass).toBe(true);
  });

  it('does not treat markdown that mentions HTML as HTML', () => {
    expect(
      evaluateMarkdownResponse(input({ body: 'Use the `<html>` tag. ' + 'x'.repeat(60) })).pass,
    ).toBe(true);
  });

  it('warns when Vary lacks Accept, and only for negotiation', () => {
    expect(evaluateMarkdownResponse(input({ vary: null })).warnings).toEqual(['vary_missing']);
    expect(evaluateMarkdownResponse(input({ vary: 'Accept-Encoding' })).warnings).toEqual([
      'vary_missing',
    ]);
    expect(evaluateMarkdownResponse(input({ vary: null, checkVary: false })).warnings).toEqual([]);
  });

  it('reports savings of 0 or less, and null without the HTML size', () => {
    expect(evaluateMarkdownResponse(input({ htmlBytes: 10 })).savingsPct).toBeLessThanOrEqual(0);
    expect(evaluateMarkdownResponse(input({ htmlBytes: 0 })).savingsPct).toBeNull();
    expect(evaluateMarkdownResponse(input({ htmlBytes: null })).savingsPct).toBeNull();
  });

  it('limits the preview to 15 lines and 1,500 characters', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `Line ${i} of the markdown body here.`).join(
      '\n',
    );
    const p = evaluateMarkdownResponse(input({ body: lines })).preview!;
    expect(p.split('\n')).toHaveLength(15);
    const wide = evaluateMarkdownResponse(input({ body: 'y'.repeat(5000) })).preview!;
    expect(wide.length).toBe(1500);
  });

  it('keeps a preview for markdown-typed failures so the user sees what came back', () => {
    const r = evaluateMarkdownResponse(input({ body: '<html><body>Not found</body></html>' }));
    expect(r.preview).toContain('Not found');
  });
});

describe('varyIncludesAccept', () => {
  it.each([
    ['Accept', true],
    ['accept, accept-encoding', true],
    ['Accept-Encoding, Accept', true],
    ['*', true],
    ['Accept-Encoding', false],
    [null, false],
    ['', false],
  ] as const)('%s -> %s', (vary, expected) => {
    expect(varyIncludesAccept(vary)).toBe(expected);
  });
});
