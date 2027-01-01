/**
 * The hosted MCP server is an audit of the user's own site, so no tool may plan
 * work on other sites. Content plans stay in the app and in the REST API.
 */
import { describe, expect, it } from 'vitest';
import { hostedToolList } from '../../scripts/generate-mcp-tool-list';
import { GENREADY_TOOL_NAMES } from '../mcp/tools';
import { weeklyWorkText } from '../mcp/prompts';

const OTHER_SITES = /\b(threads?|repl(y|ies)|pitch|outreach|reddit|content (plan|idea)s?)\b/i;

describe('the hosted MCP server', () => {
  it('has only the tools of the audit', async () => {
    const names = (await hostedToolList()).map((tool) => tool.name);
    expect([...names].sort()).toEqual([...GENREADY_TOOL_NAMES].sort());
    expect(names).toHaveLength(14);
    expect(names.filter((name) => name.includes('content_'))).toEqual([]);
  });

  it('describes no work on other sites', async () => {
    const tools = await hostedToolList();
    expect(tools.filter((tool) => OTHER_SITES.test(JSON.stringify(tool)))).toEqual([]);
    expect(weeklyWorkText('example.com')).not.toMatch(OTHER_SITES);
  });
});
