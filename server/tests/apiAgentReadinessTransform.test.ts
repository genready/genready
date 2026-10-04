import { describe, it, expect } from 'vitest';
import { transformReportForApi } from '../utils/apiResponseTransformer';

const ar = {
  detectedCount: 1,
  bonusPoints: 1,
  markdownNegotiation: {
    status: 'detected',
    message: 'm',
    details: {
      source: 'negotiation',
      reason: null,
      warnings: ['vary_missing'],
      requestAccept: 'x',
      status: 200,
      contentType: 'text/markdown',
      vary: null,
      alternateUrl: null,
      htmlBytes: 1000,
      markdownBytes: 100,
      markdownBytesCapped: false,
      savingsPct: 90,
      markdownTokens: null,
      originalTokens: null,
      preview: '# secret preview',
    },
  },
  mcpServerCard: { status: 'not_detected', message: 'n', details: { foo: 1 } },
};

function makeReport(agentReadiness: unknown) {
  return {
    id: 'r1',
    url: 'https://example.com',
    status: 'complete',
    createdAt: new Date('2026-10-04T00:00:00Z'),
    updatedAt: new Date('2026-10-04T00:01:00Z'),
    deterministicData: { agent_readiness_analysis: agentReadiness },
    aiPromptResults: {},
    contentAuthor: null,
    contentPublishedDate: null,
    contentLastUpdatedDate: null,
  } as any;
}

describe('transformReportForApi agent readiness standards', () => {
  it('adds a small details object to markdown_negotiation only', () => {
    const agent = transformReportForApi(makeReport(ar), 'full').scores.agentReadiness;
    expect(agent.standards.markdown_negotiation.details).toEqual({
      source: 'negotiation',
      reason: null,
      warnings: ['vary_missing'],
      savingsPct: 90,
      alternateUrl: null,
    });
    expect(JSON.stringify(agent)).not.toContain('secret preview');
    expect(agent.standards.mcp_server_card.details).toBeUndefined();
    expect(agent.standards.markdown_negotiation.name).toBe('Markdown for agents');
  });

  it('omits details for a report from before typed evidence existed', () => {
    const old = { ...ar, markdownNegotiation: { status: 'detected', message: 'm' } };
    const agent = transformReportForApi(makeReport(old), 'full').scores.agentReadiness;
    expect(agent.standards.markdown_negotiation.details).toBeUndefined();
  });
});
