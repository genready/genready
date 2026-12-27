/**
 * Example answers for the agent checks, one for each address, old and new.
 * They have the shape of the examples in the specifications (read 2026-12-27):
 * MCP docs/discovery.md, AI Catalog 0.9, Agent Skills discovery 0.1.0 and 0.2.0.
 */
export const OLD_MCP_CARD = {
  name: 'Example MCP',
  transport: 'streamable-http',
  endpoint: 'https://example.com/mcp',
};

/** The card format of today: the address of the server is in `remotes`. */
export const MCP_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
  name: 'com.example/weather',
  version: '1.0.0',
  description: 'Weather for a city.',
  remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }],
};

export const MCP_CATALOG_ENTRY = {
  identifier: 'urn:air:example.com:mcp:weather',
  type: 'application/mcp-server-card+json',
  url: 'https://example.com/mcp/server-card',
};

export const aiCatalog = (...entries: unknown[]) => ({ specVersion: '1.0', entries });

export const OLD_SKILLS_INDEX = {
  skills: [{ name: 'code-review', description: 'Review code.', files: ['SKILL.md'] }],
};

export const SKILLS_INDEX = {
  $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
  skills: [
    {
      name: 'code-review',
      type: 'skill-md',
      description: 'Review code for bugs, security issues, and best practices.',
      url: '/.well-known/agent-skills/code-review/SKILL.md',
      digest: `sha256:${'c4'.repeat(32)}`,
    },
  ],
};
