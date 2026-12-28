import { describe, expect, it } from 'vitest';
import { withoutComments } from './source-scan';

describe('the text of a source file without its comments', () => {
  it('leaves out both kinds of comments', () => {
    expect(withoutComments('a /* one\ntwo */ b\n// three\nc // four\nd')).toBe('a  b\n\nc \nd');
    expect(withoutComments('{/* The site. */}<p>Text</p>')).toBe('{}<p>Text</p>');
  });

  it('a type of file such as image/* does not start a comment', () => {
    const upload = '<input accept="image/*" />\n<p>Text</p>\n{/* A comment. */}';
    expect(withoutComments(upload)).toBe('<input accept="image/*" />\n<p>Text</p>\n{}');
  });

  it('an address is not a comment', () => {
    expect(withoutComments("const url = 'https://example.com';")).toContain('example.com');
  });
});
