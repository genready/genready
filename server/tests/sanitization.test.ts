import { describe, it, expect } from 'vitest';
import {
  sanitizeInput,
  detectXSS,
  sanitizeObject,
  escapeHtml,
  unescapeHtml,
  SANITIZATION_CONFIG,
} from '../utils/sanitization';

describe('sanitizeInput', () => {
  describe('plain text mode', () => {
    it('should strip all HTML tags', () => {
      const result = sanitizeInput('<p>Hello <b>world</b></p>', 'plain');
      expect(result).not.toContain('<p>');
      expect(result).not.toContain('<b>');
      expect(result).toContain('Hello');
      expect(result).toContain('world');
    });

    it('should strip script tags', () => {
      const result = sanitizeInput('<script>alert("xss")</script>Normal text', 'plain');
      expect(result).not.toContain('<script>');
      expect(result).not.toContain('alert');
      expect(result).toContain('Normal text');
    });

    it('should handle empty string', () => {
      expect(sanitizeInput('', 'plain')).toBe('');
    });

    it('should truncate to maxLength', () => {
      const input = 'a'.repeat(6000);
      const result = sanitizeInput(input, 'plain');
      expect(result.length).toBeLessThanOrEqual(SANITIZATION_CONFIG.maxLengths.plainText);
    });
  });

  describe('XSS prevention', () => {
    it('should remove event handler attributes', () => {
      const result = sanitizeInput('<img src=x onerror="alert(1)">', 'rich');
      expect(result).not.toContain('onerror');
      expect(result).not.toContain('alert');
    });

    it('should remove javascript: protocol in links', () => {
      const result = sanitizeInput('<a href="javascript:alert(1)">click</a>', 'rich');
      expect(result).not.toContain('javascript:');
    });

    it('should remove iframe tags', () => {
      const result = sanitizeInput('<iframe src="evil.com"></iframe>text', 'rich');
      expect(result).not.toContain('<iframe');
    });

    it('should remove object/embed tags', () => {
      const result = sanitizeInput('<object data="evil.swf"></object><embed src="evil">', 'rich');
      expect(result).not.toContain('<object');
      expect(result).not.toContain('<embed');
    });
  });

  describe('rich text mode', () => {
    it('should allow basic formatting tags', () => {
      const result = sanitizeInput('<p>Hello <strong>bold</strong> and <em>italic</em></p>', 'rich');
      expect(result).toContain('<strong>');
      expect(result).toContain('<em>');
    });

    it('should preserve link elements in rich mode', () => {
      const result = sanitizeInput('<a href="https://example.com">link</a>', 'rich');
      expect(result).toContain('<a');
      expect(result).toContain('link</a>');
    });
  });

  describe('strict mode', () => {
    it('should only allow minimal tags', () => {
      const result = sanitizeInput('<p>Hello <strong>bold</strong> <a href="x">link</a></p>', 'strict');
      expect(result).toContain('<strong>');
      expect(result).not.toContain('<a');
    });
  });
});

describe('detectXSS', () => {
  it('should detect script tags', () => {
    const result = detectXSS('<script>alert(1)</script>');
    expect(result.isClean).toBe(false);
    expect(result.threats).toContain('Script tags detected');
  });

  it('should detect event handlers', () => {
    const result = detectXSS('<img onerror="alert(1)">');
    expect(result.isClean).toBe(false);
    expect(result.threats).toContain('Event handlers detected');
  });

  it('should detect javascript protocol', () => {
    const result = detectXSS('javascript:alert(1)');
    expect(result.isClean).toBe(false);
    expect(result.threats).toContain('JavaScript protocol detected');
  });

  it('should detect iframe tags', () => {
    const result = detectXSS('<iframe src="evil.com"></iframe>');
    expect(result.isClean).toBe(false);
  });

  it('should pass clean input', () => {
    const result = detectXSS('Hello, this is normal text with <no> special meaning');
    // Note: "<no>" is not a known XSS vector
    expect(result.threats.length).toBe(0);
  });

  it('should pass plain text', () => {
    const result = detectXSS('Just a regular string with no HTML');
    expect(result.isClean).toBe(true);
  });
});

describe('sanitizeObject', () => {
  it('should sanitize all string values recursively', () => {
    const result = sanitizeObject({
      name: '<script>evil</script>John',
      nested: { bio: '<img onerror=alert(1)>Bio text' },
    });
    expect(result.name).not.toContain('<script>');
    expect(result.nested.bio).not.toContain('onerror');
  });

  it('should handle arrays', () => {
    const result = sanitizeObject(['<b>bold</b>', '<script>x</script>']);
    expect(result[0]).not.toContain('<b>');
    expect(result[1]).not.toContain('<script>');
  });

  it('should pass through non-string values', () => {
    const result = sanitizeObject({ count: 42, active: true, data: null });
    expect(result.count).toBe(42);
    expect(result.active).toBe(true);
    expect(result.data).toBeNull();
  });
});

describe('escapeHtml / unescapeHtml', () => {
  it('should escape special HTML characters', () => {
    expect(escapeHtml('<script>"alert"</script>')).toBe(
      '&lt;script&gt;&quot;alert&quot;&lt;&#x2F;script&gt;'
    );
  });

  it('should escape ampersands', () => {
    expect(escapeHtml('a & b')).toBe('a &amp; b');
  });

  it('should roundtrip escape/unescape', () => {
    const original = 'Hello <world> & "friends"';
    expect(unescapeHtml(escapeHtml(original))).toBe(original);
  });
});
