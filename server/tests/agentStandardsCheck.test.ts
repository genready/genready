import { describe, it, expect } from 'vitest';
import { computeAgentStandards, AGENT_STANDARDS } from '../services/siteChecks/agentStandards';

describe('computeAgentStandards', () => {
  it('dedupes with any-page-detected semantics', () => {
    const reports = [
      { mcpServerCard: { status: 'not_detected' }, x402: { status: 'detected' } },
      { mcpServerCard: { status: 'detected' }, nlweb: { status: 'unknown' } },
      undefined, // pre-agent-readiness report without the key
    ];
    const result = computeAgentStandards(reports);
    expect(result.totalCount).toBe(AGENT_STANDARDS.length);
    expect(result.detectedCount).toBe(2);
    expect(result.standards.find((s) => s.key === 'mcpServerCard')!.detected).toBe(true);
    expect(result.standards.find((s) => s.key === 'x402')!.detected).toBe(true);
    expect(result.standards.find((s) => s.key === 'nlweb')!.detected).toBe(false);
    expect(result.status).toBe('pass');
  });

  it('warns when nothing is detected and every entry has fix text', () => {
    const result = computeAgentStandards([{}]);
    expect(result.detectedCount).toBe(0);
    expect(result.status).toBe('warn');
    for (const s of result.standards) {
      expect(s.fix.length).toBeGreaterThan(10);
      expect(s.label.length).toBeGreaterThan(2);
    }
  });
});
