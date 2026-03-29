import { describe, it, expect, vi } from 'vitest';

// Mock the AI service to avoid DATABASE_URL requirement
vi.mock('../services/ai', () => ({
  aiService: {
    performSemanticAnalysis: vi.fn().mockResolvedValue('{}'),
  },
}));

// Mock storage/db to avoid DATABASE_URL requirement
vi.mock('../db', () => ({
  db: {},
  pool: {},
}));

vi.mock('../storage', () => ({
  storage: {},
}));

import { extractPageSignals } from '../services/pageTypeDetection';

// Minimal HTML for testing URL pattern matching
const minimalHtml = '<html><head><title>Test</title></head><body><h1>Test</h1></body></html>';

describe('URL pattern matching for compound paths', () => {
  it('/ai-topics matches /topics pattern', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/ai-topics');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/trending-topics matches /topics pattern', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/trending-topics');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/topics matches directly', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/topics');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/topics/ with trailing slash matches', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/topics/');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/blog/my-topic should NOT match /topics', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/blog/my-topic');
    expect(signals.urlPatterns).not.toContain('/topics');
  });

  it('/all-topics matches /topics via compound path', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/all-topics');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/trending_topics matches /topics via compound path (underscore)', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/trending_topics');
    expect(signals.urlPatterns).toContain('/topics');
  });

  it('/ai-trending matches /trending pattern', () => {
    const signals = extractPageSignals(minimalHtml, 'https://example.com/ai-trending');
    expect(signals.urlPatterns).toContain('/trending');
  });
});
