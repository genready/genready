import { describe, it, expect } from 'vitest';
import { analyzeInvisibleChars } from '../services/invisibleCharService';

describe('analyzeInvisibleChars — core detection', () => {
  it('reports nothing for plain prose with no invisible characters', () => {
    const result = analyzeInvisibleChars('<p>The quick brown fox jumps over the lazy dog.</p>');

    expect(result.suspiciousCount).toBe(0);
    expect(result.contextualCount).toBe(0);
    expect(result.verdict).toBe('none');
    expect(result.characters).toEqual([]);
  });

  it('flags a zero width space as suspicious', () => {
    const result = analyzeInvisibleChars('<p>Hello\u200Bworld, this is a test.</p>');

    expect(result.suspiciousCount).toBe(1);
    expect(result.verdict).toBe('suspicious');
    expect(result.characters).toEqual([
      { codePoint: 'U+200B', name: 'ZERO WIDTH SPACE', count: 1, category: 'suspicious' },
    ]);
  });
});

describe('analyzeInvisibleChars — false-positive guards', () => {
  it('does not flag the non-breaking space, which is ubiquitous in real markup', () => {
    const result = analyzeInvisibleChars('<p>10&nbsp;kg of flour&nbsp;&mdash; roughly.</p>');

    expect(result.verdict).toBe('none');
    expect(result.characters).toEqual([]);
  });

  it('classifies a zero width non-joiner as contextual, not suspicious', () => {
    // ZWNJ is required orthography in Persian, Hindi and other scripts.
    const result = analyzeInvisibleChars('<p>\u200Cmarker</p>');

    expect(result.suspiciousCount).toBe(0);
    expect(result.contextualCount).toBe(1);
    expect(result.verdict).toBe('contextual');
  });

  it('does not count zero width joiners that form an emoji sequence', () => {
    // Family emoji: U+1F468 ZWJ U+1F469 ZWJ U+1F467 — two entirely legitimate ZWJs.
    const result = analyzeInvisibleChars(
      '<p>Our team \u{1F468}\u200D\u{1F469}\u200D\u{1F467} grew.</p>',
    );

    expect(result.verdict).toBe('none');
    expect(result.characters).toEqual([]);
  });

  it('counts a zero width joiner between ordinary letters as contextual', () => {
    const result = analyzeInvisibleChars('<p>ab\u200Dcd</p>');

    expect(result.contextualCount).toBe(1);
    expect(result.verdict).toBe('contextual');
  });

  it('classifies the narrow no-break space as contextual', () => {
    // Cited as a ChatGPT tell, but also correct French typography.
    const result = analyzeInvisibleChars('<p>Bonjour\u202F!</p>');

    expect(result.suspiciousCount).toBe(0);
    expect(result.contextualCount).toBe(1);
  });

  it('flags U+FEFF inside body text as suspicious', () => {
    const result = analyzeInvisibleChars('<p>Hel\uFEFFlo there</p>');

    expect(result.suspiciousCount).toBe(1);
    expect(result.verdict).toBe('suspicious');
  });

  it('ignores a byte order mark at the very start of the document', () => {
    const result = analyzeInvisibleChars('\uFEFF<html><body><p>Hello there</p></body></html>');

    expect(result.verdict).toBe('none');
  });

  it('ignores invisible characters inside script and style elements', () => {
    const result = analyzeInvisibleChars(
      '<html><body><script>var a="\u200B\u200B";</script><style>.x{content:"\u200B"}</style><p>Clean copy.</p></body></html>',
    );

    expect(result.verdict).toBe('none');
  });
});

describe('analyzeInvisibleChars — Unicode TAGS block', () => {
  it('flags characters from the TAGS block as suspicious', () => {
    // U+E0020..U+E007F carry hidden instructions in prompt-injection payloads.
    const hidden = [...'hi'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
    const result = analyzeInvisibleChars(`<p>Ordinary sentence.${hidden}</p>`);

    expect(result.suspiciousCount).toBe(2);
    expect(result.verdict).toBe('suspicious');
    expect(result.characters[0].name).toBe('TAG CHARACTER');
  });
});

describe('analyzeInvisibleChars — mathematics', () => {
  it('treats the invisible math operators as contextual, not suspicious', () => {
    // MathML and MathJax's assistive output insert these for correct semantics,
    // so a science or education page carries them with no hidden payload.
    const result = analyzeInvisibleChars('<p>Let <math>2⁢x</math> and f⁡(x).</p>');

    expect(result.suspiciousCount).toBe(0);
    expect(result.contextualCount).toBe(2);
    expect(result.verdict).toBe('contextual');
  });
});

describe('analyzeInvisibleChars — BOM position', () => {
  it('flags U+FEFF when it is the first character of the body copy', () => {
    // Only a file-level BOM is legitimate. A U+FEFF at the head of rendered
    // prose is exactly where a marker would be planted, so it must not be
    // mistaken for one and stripped.
    const result = analyzeInvisibleChars('<html><body><p>﻿Hello there.</p></body></html>');

    expect(result.suspiciousCount).toBe(1);
    expect(result.verdict).toBe('suspicious');
  });
});
