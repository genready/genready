/** Cloudflare's managed robots.txt block, from developers.cloudflare.com (trimmed to two bots). */
export const CLOUDFLARE_ROBOTS = `# BEGIN Cloudflare Managed content

User-Agent: *
Content-signal: search=yes, ai-train=no, use=reference
Allow: /

User-agent: ClaudeBot
Disallow: /

User-agent: GPTBot
Disallow: /

# END Cloudflare Managed Content
`;
