import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

/** The guide as the server sends it. `address` is the address of a self-hosted copy. */
async function guide(address?: string) {
  vi.resetModules();
  vi.doMock('@shared/selfHost', async () => ({
    ...(await vi.importActual<object>('@shared/selfHost')),
    selfHost: () => (address ? { address, turnstileSiteKey: null } : null),
  }));
  const { default: McpDocs } = await import('./mcp-docs');
  return load(
    renderToString(
      <Router ssrPath="/docs/mcp">
        <McpDocs />
      </Router>,
    ),
  );
}
afterEach(() => vi.doUnmock('@shared/selfHost'));

const codes = ($: Awaited<ReturnType<typeof guide>>, id: string) =>
  $(`section#${id} pre code`)
    .map((_, code) => $(code).text())
    .get();

describe('the MCP guide', () => {
  it.each([
    ['the cloud', undefined, 'https://genready.ai/mcp'],
    ['a self-hosted copy', 'https://ready.example.org', 'https://ready.example.org/mcp'],
  ])('connects ChatGPT, Claude and Hermes to %s', async (_, address, server) => {
    const $ = await guide(address);
    expect(codes($, 'chatgpt')).toContain(server);
    expect(codes($, 'claude')).toContain(server);
    expect(codes($, 'hermes')).toContain(`hermes mcp add genready --url ${server} --auth oauth`);
    const parts = $('nav[aria-label="On this page"] a')
      .map((_i, link) => $(link).attr('href'))
      .get();
    for (const part of parts) expect($(part), part).toHaveLength(1);
    expect(parts).toEqual(expect.arrayContaining(['#chatgpt', '#claude', '#hermes']));
  });

  it('tells the owner of a copy that ChatGPT and Claude must reach it', async () => {
    const note = 'public HTTPS address';
    expect((await guide('https://ready.example.org'))('#chatgpt').text()).toContain(note);
    expect((await guide('https://ready.example.org'))('#claude').text()).toContain(note);
    expect((await guide())('main').text()).not.toContain(note);
  });

  it('says that the check of a fix needs a paid plan, only in the cloud', async () => {
    expect((await guide()).text()).toContain('checks each fix on the live site (paid plans)');
    expect((await guide('https://ready.example.org')).text()).not.toMatch(/paid plan/);
  });

  it('links to our plugin and connector in the Claude directory only in the cloud, which the listing uses', async () => {
    const connector = 'a[href="https://claude.ai/directory/genready"]';
    const plugin = 'a[href*="42bccf43-c376-4481-b6b0-b14aefab52b6"]';
    const cloud = await guide();
    expect(cloud(`section#claude ${connector}`)).toHaveLength(1);
    expect(cloud(`section#claude ${plugin}`)).toHaveLength(1);
    expect(cloud(`section#installation ${plugin}`)).toHaveLength(1);
    const copy = await guide('https://ready.example.org');
    expect(copy(`${connector}, ${plugin}`)).toHaveLength(0);
  });

  it('uses the names that Cursor and Windsurf have now, next to the old ones', async () => {
    const $ = await guide();
    const tabs = $('#installation label')
      .map((_, tab) => $(tab).text())
      .get();
    expect(tabs).toContain('Grok Build (Cursor)');
    expect(tabs).toContain('Devin Desktop (Windsurf)');
    const page = $.root().text();
    expect(page).toContain('~/.cursor/mcp.json');
    expect(page).toContain('~/.config/devin/mcp_config.json');
  });
});
