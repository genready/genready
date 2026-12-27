/**
 * Agent Readiness help articles: one overview plus one per standard the
 * report checks. Each describes exactly what server/services/
 * agentReadinessAnalysis.ts probes for, so a reader can make their site pass
 * the check rather than a looser reading of the spec. When a detector changes,
 * change its article here and re-seed it with --force --only=<metricKey>.
 *
 * These are standalone /help/ pages: metricKey equals the slug, and the
 * report's help drawer keeps its short local copy (client/src/lib/
 * metric-help.ts) and links here through helpSlug.
 */
import type { SeedArticle } from './help-articles';

export const agentReadinessArticles: SeedArticle[] = [
  {
    title: 'Agent Readiness: How GenReady Checks Whether AI Agents Can Use Your Site',
    slug: 'what-is-agent-readiness',
    helpCategory: 'agent-readiness',
    helpOrder: 10,
    metricKey: 'what-is-agent-readiness',
    excerpt:
      'The eight agent standards we probe for, how they affect your score, and which one to add first.',
    content: `
<h2>What this section of your report checks</h2>
<p>Most of your report is about whether AI search engines can read and cite your pages. Agent Readiness asks a different question: can an AI agent do something on your site? Book, buy, query your data, call your API, pay for a resource.</p>
<p>Eight new standards describe files and addresses where an agent can find out what a site can do. We check them on every scan:</p>
<table>
<thead><tr><th>Standard</th><th>What we fetch</th><th>Who it is for</th></tr></thead>
<tbody>
<tr><td>Markdown for agents</td><td>Your page, with <code>Accept: text/markdown</code></td><td>Any site with content worth reading</td></tr>
<tr><td>MCP Server Card</td><td><code>/.well-known/ai-catalog.json</code></td><td>Products that run an MCP server</td></tr>
<tr><td>A2A Agent Card</td><td><code>/.well-known/agent-card.json</code></td><td>Products that run their own agent</td></tr>
<tr><td>Agent Skills</td><td><code>/.well-known/agent-skills/index.json</code></td><td>Products with an API or a workflow to teach</td></tr>
<tr><td>webMCP</td><td>Inline scripts in your page</td><td>Sites with forms, search, or checkout</td></tr>
<tr><td>NLWeb</td><td><code>POST /ask</code></td><td>Large, structured catalogs</td></tr>
<tr><td>UCP Commerce</td><td><code>/.well-known/ucp</code></td><td>Online stores</td></tr>
<tr><td>x402 Payments</td><td><code>/.well-known/x402.json</code></td><td>Paid APIs and paid content</td></tr>
</tbody>
</table>

<h2>How it affects your score</h2>
<p>Agent Readiness is bonus-only. Each standard we detect adds 1 point to your total score, up to 4 points. A site with none of them loses nothing, which is where nearly every site on the web is today.</p>
<p>Each check ends in one of three states. "Detected" means we found a working implementation. "Not detected" means we looked and it was not there, or it did not match the format. "Could not check" means the request timed out, or your server answered with a rate limit or a 5xx error. That result is inconclusive, and the next scan tries again.</p>

<h2>Why a 200 response is not enough</h2>
<p>Many sites answer every unknown URL with their homepage and a 200 status. If we counted that, every single-page app would pass every check. So we never trust the status code alone. A file must come back as JSON, not HTML, and must contain the fields an agent needs to use it. Each article in this section lists those fields.</p>

<h2>Where to start</h2>
<p>For a content site or blog, start with Markdown for agents. It is often a setting in your CDN or docs platform.</p>
<p>For a SaaS product with an API, publish an Agent Skills index first, then an MCP server card if you already run an MCP server.</p>
<p>For an online store, look at UCP. Most large commerce platforms can generate the manifest for you. If you sell data or API access per request, look at x402.</p>
<p>These standards are new, and almost no site has them. We do not know which ones will stay. Add one only if you have a use for it, for example an API or a shop. Publish one at a time and scan again after each.</p>
<p>The standards still change. We look for MCP server cards, Agent Skills and webMCP at the addresses and names of today, and the older ones also count.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Run <code>curl -s -D - -o /dev/null -H "Accept: text/markdown" https://yoursite.com/</code>. If the <code>content-type</code> line says <code>text/markdown</code>, you already pass one check. If it says <code>text/html</code>, start with the Markdown for agents article.</p>
</div>`,
  },
  {
    title: 'Markdown for agents: send a markdown version of your pages',
    slug: 'markdown-content-negotiation',
    helpCategory: 'agent-readiness',
    helpOrder: 20,
    metricKey: 'markdown-content-negotiation',
    excerpt:
      'Send a markdown version of your pages to AI agents. This article tells you what GenReady checks, what each result means, and how to add it on six platforms.',
    content: `
<h2>In short</h2>
<p>An AI agent can ask your server for a markdown version of a page. It does this with the HTTP Accept header. When your server sends markdown, the agent reads your content and not your page layout. On Cloudflare, this takes one setting. Mintlify sends markdown by default.</p>

<h2>Why it is important</h2>
<p>An AI agent pays for each token that it reads. Most of an HTML page is navigation, scripts and layout. In October 2026, we tested pages on Cloudflare, Vercel, Mintlify and genready.ai. The markdown version was 84% to 99% smaller than the HTML. The agent also gets less noise, so it is less likely to quote your cookie banner.</p>
<p>A detected markdown version adds +1 to your GenReady score. Not all AI agents ask for markdown. Claude Code and OpenCode send an Accept header that asks for markdown. We found no source that shows OpenAI or Perplexity agents send it.</p>

<h2>What GenReady checks</h2>
<p>GenReady requests your page again with this Accept header:</p>
<pre><code>text/markdown, text/html;q=0.9, */*;q=0.8</code></pre>
<p>The check passes when all of these are true:</p>
<ul>
<li>The status is 2xx.</li>
<li>The Content-Type header is <code>text/markdown</code>.</li>
<li>The body is markdown. It has at least 50 characters that are not spaces, and it does not start with an HTML document tag such as <code>&lt;html&gt;</code>.</li>
</ul>
<p>If your server sends HTML, GenReady looks for a .md link on the page or in the Link header. A .md link is <code>&lt;link rel="alternate" type="text/markdown" href="..."&gt;</code>. If that URL sends markdown, the check also passes.</p>
<p>A markdown response without <code>Vary: Accept</code> passes with a warning. In a site scan, GenReady also shows how many of your pages send markdown.</p>

<h2>What your result means</h2>
<table>
<thead><tr><th>Result</th><th>What it means</th><th>What to do</th></tr></thead>
<tbody>
<tr id="reason-html-returned"><td>Not served: HTML</td><td>Your server sent HTML for the markdown request.</td><td>Find your platform in the platform guides below.</td></tr>
<tr id="reason-wrong-content-type"><td>Not served: wrong Content-Type</td><td>The Content-Type header is not <code>text/markdown</code>.</td><td>Set <code>Content-Type: text/markdown; charset=utf-8</code>. Do not use <code>text/x-markdown</code> or <code>text/plain</code>.</td></tr>
<tr id="reason-html-labelled-markdown"><td>Not served: HTML as markdown</td><td>The header says <code>text/markdown</code>, but the body starts with HTML.</td><td>Convert the main content to markdown before you send it.</td></tr>
<tr id="reason-empty-body"><td>Not served: empty body</td><td>The body has fewer than 50 characters that are not spaces.</td><td>Send the full main content of the page.</td></tr>
<tr id="reason-http-error"><td>Not served: error status</td><td>Your server sent an error status, for example 404 or 406.</td><td>Make the rule for the Accept header send status 200.</td></tr>
<tr id="reason-alternate"><td>Served via .md link</td><td>The page links to a working markdown version. This passes.</td><td>Also send the markdown version at the page URL. Then agents do not have to find the link first.</td></tr>
<tr id="reason-alternate-broken"><td>Not served: .md link does not work</td><td>The page has a .md link, but that URL does not send markdown.</td><td>Repair the URL, or remove the .md link from the page.</td></tr>
<tr id="reason-vary-missing"><td>Served as markdown, Vary header missing</td><td>Your server sends markdown without <code>Vary: Accept</code>. This passes with a warning.</td><td>Add <code>Vary: Accept</code> to the markdown response and to the HTML response.</td></tr>
<tr id="reason-check-failed"><td>Check failed</td><td>We could not do the check. The server did not reply in 3 seconds, the connection failed, or a redirect went to a private address.</td><td>Do a check that the page opens from a public network. Then scan the page again.</td></tr>
</tbody>
</table>

<h2>For your developer</h2>
<p><strong>Warning:</strong> Without <code>Vary: Accept</code>, a CDN or page cache can store one version and send it to everyone. People can then get markdown, or agents can get HTML.</p>
<ol>
<li>Read the Accept header of each GET request.</li>
<li>Send markdown when the q value of <code>text/markdown</code> is equal to or higher than the q value of <code>text/html</code>.</li>
<li>Treat equal q values as a request for markdown. Some agents send <code>text/markdown, text/html, */*</code>.</li>
<li>Send status 200 and <code>Content-Type: text/markdown; charset=utf-8</code>.</li>
<li>Send the main content only: the title, headings, text, lists, tables and links.</li>
<li>Add <code>Vary: Accept</code> to the markdown response and to the HTML response.</li>
</ol>
<p>Convert your content to markdown when you publish it, and store the result. Conversion on each request also works, but it uses CPU for each agent visit.</p>

<h2>Platform guides</h2>
<p>Find your platform below. Each guide shows the date of our last check of the vendor documentation.</p>

<h3>Cloudflare</h3>
<p>Cloudflare can convert your HTML pages to markdown at its edge. You do not have to change your server. The Cloudflare feature is named Markdown for Agents. It is available on the Pro, Business and Enterprise plans.</p>
<p><strong>Warning:</strong> If your server sends no <code>Content-Signal</code> header, Cloudflare adds <code>ai-train=yes, search=yes, ai-input=yes</code> to the markdown response. Set your own Content-Signal first if you do not want AI training. See <a href="/help/ai-usage-preferences-content-signals">AI usage preferences</a>.</p>
<ol>
<li>In the Cloudflare dashboard, select your account and your zone.</li>
<li>Open <strong>AI Crawl Control</strong>.</li>
<li>Turn on the Cloudflare setting <strong>Markdown for Agents</strong>.</li>
<li>To use it on some paths only, add a Configuration Rule with the Cloudflare setting <strong>Markdown for Agents</strong>.</li>
</ol>
<p>Cloudflare adds <code>Vary: Accept</code> and the token headers <code>x-markdown-tokens</code> and <code>x-original-tokens</code>. It converts HTML responses up to 2 MB.</p>
<p>Source: <a href="https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/">Cloudflare documentation</a>. Checked: 2026-10-05.</p>

<h3>Vercel and Next.js</h3>
<p>Vercel recommends a rewrite in <code>next.config.ts</code>. The rewrite sends requests with <code>text/markdown</code> in the Accept header to a route that returns markdown.</p>
<ol>
<li>Create a route handler that returns the markdown version of a page with <code>Content-Type: text/markdown</code>.</li>
<li>Add a rewrite with a <code>has</code> condition on the <code>accept</code> header, in <code>beforeFiles</code>.</li>
<li>Add <code>Vary: Accept</code> to the markdown response in the route handler. The Vercel examples do not set it.</li>
<li>Add <code>Vary: Accept</code> to the HTML response with a <code>headers()</code> rule in <code>next.config.ts</code>.</li>
<li>Deploy, and test the page with curl.</li>
</ol>
<pre><code>// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  rewrites() {
    return {
      beforeFiles: [
        {
          source: '/docs/:path*',
          has: [{ type: 'header', key: 'accept', value: '(.*)text/markdown(.*)' }],
          destination: '/docs/:path*.md',
        },
      ],
    };
  },
};

export default nextConfig;</code></pre>
<p>Source: <a href="https://vercel.com/kb/guide/how-to-serve-documentation-for-agents">Vercel guide</a> and <a href="https://vercel.com/blog/making-agent-friendly-pages-with-content-negotiation">Vercel blog</a>. Checked: 2026-10-05.</p>

<h3>Netlify</h3>
<p>We found no Netlify setting for this. Use an Edge Function that reads the Accept header. Your build must also write a markdown version of each page, for example <code>index.md</code> next to <code>index.html</code>.</p>
<p><strong>Warning:</strong> The Edge Function runs only for markdown requests, so your HTML responses do not get <code>Vary: Accept</code> from it. Add <code>Vary: Accept</code> to your HTML files with a <code>[[headers]]</code> rule in <code>netlify.toml</code>. Netlify custom headers do not apply to Edge Function responses.</p>
<ol>
<li>Make your build write a markdown version of each page next to its HTML file.</li>
<li>Create the file <code>netlify/edge-functions/markdown.ts</code>.</li>
<li>In its <code>config</code>, set <code>header: { accept: 'text/markdown' }</code>. The function then runs only for markdown requests.</li>
<li>In the function, return the markdown version with <code>Content-Type: text/markdown</code> and <code>Vary: Accept</code>.</li>
<li>If a page has no markdown version, return nothing. Netlify then sends the HTML.</li>
</ol>
<p>Source: <a href="https://kittygiraudel.com/2026/04/20/content-negotiation-on-netlify/">guide by Kitty Giraudel</a> and the <a href="https://docs.netlify.com/build/edge-functions/declarations/">Netlify Edge Functions documentation</a>. Netlify has no guide for this. Checked: 2026-10-05.</p>

<h3>WordPress</h3>
<p>WordPress needs a plugin for this. The plugins are new, and most have fewer than 1,000 active installs. Two examples that had updates in 2026:</p>
<ul>
<li><a href="https://wordpress.org/plugins/mescio-for-agents/">Mescio for Agents</a>, in the WordPress.org directory. When it finds LiteSpeed Cache or WP Rocket, it does not send markdown at the page URL. It then uses a separate REST URL.</li>
<li><a href="https://github.com/roots/post-content-to-markdown">Post Content to Markdown</a> by Roots, installed with Composer. An open issue reports that it sends HTML for <code>text/markdown, text/html, */*</code>.</li>
</ul>
<p><strong>Warning:</strong> Some page caches ignore <code>Vary: Accept</code>, for example LiteSpeed Cache, WP Rocket and Cloudflare APO. They can then send the markdown version to people. Open your pages in a browser after you install the plugin.</p>
<ol>
<li>Install and activate the plugin.</li>
<li>Clear your page cache.</li>
<li>Test a post with curl.</li>
<li>Open the same post in a browser, and do a check that you get the normal page.</li>
</ol>
<p>We did not test these plugins on a live site. Source: the plugin pages above. Checked: 2026-10-05.</p>

<h3>Documentation platforms</h3>
<p>Some documentation platforms send markdown by default. Do a check of your platform before you change anything.</p>
<ul>
<li><strong>Mintlify</strong> sends markdown for the Accept header, and at each page URL with <code>.md</code> added. You do not have to configure it.</li>
<li><strong>GitBook</strong> supports the Accept header and <code>.md</code> URLs.</li>
<li><strong>Fern</strong> supports the Accept header and <code>.md</code> URLs.</li>
<li><strong>Docusaurus</strong> has no content negotiation. A plugin can make <code>.md</code> files. Then add a rule on your host, as in the Vercel or Netlify guide.</li>
</ul>
<p>Source: <a href="https://www.mintlify.com/docs/ai-native">Mintlify</a>, <a href="https://gitbook.com/docs/publishing-documentation/llm-ready-docs">GitBook</a> and <a href="https://buildwithfern.com/learn/docs/ai-features/markdown">Fern</a> documentation. Checked: 2026-10-05.</p>

<h3>Any server</h3>
<p>On your own server, the rule is the same everywhere. Read the Accept header. If it prefers <code>text/markdown</code>, send the markdown version. Always send <code>Vary: Accept</code>.</p>
<p>This Express example sends a stored markdown file for each docs page:</p>
<pre><code>import express from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const app = express();

app.use((req, res, next) =&gt; {
  res.vary('Accept');
  next();
});

app.get('/docs/:slug', async (req, res, next) =&gt; {
  if (req.accepts(['text/html', 'text/markdown']) !== 'text/markdown') return next();
  if (!/^[a-z0-9-]+$/.test(req.params.slug)) return next();
  try {
    const md = await readFile(path.join('content', 'docs', \`\${req.params.slug}.md\`), 'utf8');
    res.type('text/markdown; charset=utf-8').send(md);
  } catch {
    next(); // no markdown version: send the HTML page
  }
});</code></pre>
<p>We tested this example with Express 4. It sends markdown for <code>text/markdown, text/html, */*</code>. It sends HTML for the Accept header of a browser.</p>
<p>On Nginx, use a <code>map</code> on <code>$http_accept</code> to select a <code>.md</code> file. Add <code>add_header Vary Accept always</code>, and add <code>text/markdown md</code> to <code>types</code>. A <code>map</code> on the header text also matches <code>text/markdown;q=0</code>. We did not test an Nginx configuration.</p>
<p>Source: <a href="https://expressjs.com/en/api.html#req.accepts">Express documentation</a>. Checked: 2026-10-05.</p>

<h2>Test it yourself</h2>
<p>Run this command. Replace the URL with one of your pages.</p>
<pre><code>curl -s -D - -o /dev/null -H "Accept: text/markdown, text/html;q=0.9, */*;q=0.8" https://yoursite.com/page</code></pre>
<p>Look for <code>content-type: text/markdown</code> and <code>vary: Accept</code> in the output. Then run the command without the Accept header. You must get <code>text/html</code>.</p>
<p>Use a GET request, as in this command. Some servers send markdown only for GET, so <code>curl -I</code> can show HTML.</p>
<p>genready.ai sends markdown for its home page, help center and blog. Try <code>curl -H "Accept: text/markdown" https://genready.ai/help</code>.</p>

<h2>Markdown for agents and llms.txt</h2>
<p>llms.txt and markdown negotiation work together. llms.txt is a list of the important pages on your site, and its links can point to markdown versions. Markdown negotiation sends the markdown version at the normal page URL. See <a href="/help/llms-txt-file">the llms.txt article</a>.</p>`,
  },
  {
    title: 'MCP Server Card: A File That Describes Your MCP Server',
    slug: 'mcp-server-cards-explained',
    helpCategory: 'agent-readiness',
    helpOrder: 30,
    metricKey: 'mcp-server-cards-explained',
    excerpt:
      'A JSON file that says where your MCP server is, and the catalog that links to it. What we check, two examples, and common mistakes.',
    content: `
<h2>What we check</h2>
<p>We look for <code>/.well-known/ai-catalog.json</code>. This is the address in <a href="https://modelcontextprotocol.io/seps/2127-mcp-server-cards">the standard</a>: a catalog that links to the card.</p>
<p>The catalog passes when it is JSON (not HTML), has a <code>specVersion</code>, and has an entry with an <code>identifier</code>, the type <code>application/mcp-server-card+json</code>, and the <code>url</code> of the card or the card itself in <code>data</code>. We do not open the link, so check yourself that it works.</p>
<p>A card at one of the older addresses, such as <code>/.well-known/mcp/server-card.json</code>, also passes. It needs a <code>name</code> and a way to connect, for example <code>remotes</code> or <code>endpoint</code>.</p>
<p>When we find a card, we also check <code>/.well-known/oauth-authorization-server</code> for OAuth discovery metadata (RFC 8414). That shows up as a detail in your report and does not affect the score.</p>

<h2>What an MCP server card is for</h2>
<p>MCP, the Model Context Protocol, is how AI clients such as Claude connect to outside tools and data. If your product runs an MCP server, the card describes it in one file. The idea is that a client finds the server from your domain. We do not know of an AI assistant that looks for the card on its own, so also give the server address in your docs.</p>
<p>The card only announces the server. It is not the server. If you do not run an MCP server, this check is not for you, and missing it costs you nothing.</p>

<h2>A minimal card</h2>
<pre><code>{
  "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
  "name": "com.acme/widgets",
  "version": "1.0.0",
  "description": "Search the Acme catalog and check order status.",
  "remotes": [{ "type": "streamable-http", "url": "https://acme.com/mcp" }]
}</code></pre>
<p>The card can have any address. The standard recommends the address of your MCP server plus <code>/server-card</code>, here <code>https://acme.com/mcp/server-card</code>.</p>

<h2>The catalog that links to it</h2>
<p>Publish this file at <code>/.well-known/ai-catalog.json</code>:</p>
<pre><code>{
  "specVersion": "1.0",
  "entries": [
    {
      "identifier": "urn:air:acme.com:mcp:widgets",
      "type": "application/mcp-server-card+json",
      "url": "https://acme.com/mcp/server-card"
    }
  ]
}</code></pre>
<p>The format can still change, so check <a href="https://github.com/modelcontextprotocol/experimental-ext-server-card/blob/main/docs/discovery.md">the MCP text of today</a> for the full field list.</p>

<h2>Common reasons it fails</h2>
<ul>
<li>The path returns your SPA's HTML shell with a 200 status. We reject any HTML content type.</li>
<li>The file contains invalid JSON, often a trailing comma.</li>
<li>The catalog has no entry with the type <code>application/mcp-server-card+json</code>, or the entry has no <code>url</code> and no <code>data</code>.</li>
<li>The file sits behind a login, a bot challenge, or a firewall rule that blocks unfamiliar user agents.</li>
</ul>

<h2>Test it</h2>
<pre><code>curl -s -D - https://yoursite.com/.well-known/ai-catalog.json
# expect: a 200, content-type: application/ai-catalog+json or application/json, and your catalog</code></pre>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your MCP server is already running, the card and the catalog are two static JSON files. Publish the card, and link to it from <code>/.well-known/ai-catalog.json</code>.</p>
</div>`,
  },
  {
    title: 'A2A Agent Card: Making Your Agent Discoverable to Other Agents',
    slug: 'a2a-agent-cards-explained',
    helpCategory: 'agent-readiness',
    helpOrder: 40,
    metricKey: 'a2a-agent-cards-explained',
    excerpt:
      'How other agents find and talk to yours through the Agent2Agent protocol. The paths we check, the fields we require, and an example card.',
    content: `
<h2>What we check</h2>
<p>We fetch <code>/.well-known/agent-card.json</code>, which is the path in the current A2A specification. If that fails, we try the older <code>/.well-known/agent.json</code>.</p>
<p>A card counts as valid when it is JSON, has a <code>name</code> string, and has at least one of: a <code>url</code> string, a <code>skills</code> array, or a <code>capabilities</code> object. If the card mentions A2UI, we note it as a detail in your report.</p>

<h2>What A2A is</h2>
<p>A2A (Agent2Agent) is an open protocol for agents talking to other agents. It started at Google and is now run as a Linux Foundation project. If your product has its own agent, for example a support agent or a booking agent, the agent card is how another company's agent finds out what yours can do, where to send requests, and how to authenticate.</p>
<p>If you do not run an agent, skip this one. An MCP server card or an Agent Skills index is usually the better fit for exposing a product to agents.</p>

<h2>An example card</h2>
<pre><code>{
  "name": "Acme Booking Agent",
  "description": "Checks availability and books appointments at Acme clinics.",
  "url": "https://acme.com/a2a",
  "version": "1.0.0",
  "capabilities": { "streaming": true },
  "defaultInputModes": ["text/plain"],
  "defaultOutputModes": ["text/plain", "application/json"],
  "skills": [
    {
      "id": "book-appointment",
      "name": "Book an appointment",
      "description": "Finds a free slot at a named clinic and books it."
    }
  ]
}</code></pre>
<p>The A2A specification defines more fields, including security schemes and a signature block for signed cards. Validate against the published schema before relying on it in production.</p>

<h2>Common reasons it fails</h2>
<ul>
<li>The card is only at <code>/.well-known/agent.json</code> and that path returns HTML. Publish at <code>agent-card.json</code>.</li>
<li>The card lists no URL, skills or capabilities, so another agent cannot tell what to do with it.</li>
<li>A bot-protection rule challenges our request. Agents get the same challenge.</li>
</ul>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Write the <code>skills</code> list the way you would brief a new colleague: one skill per task, each with a name and a one-sentence description of what it does. Those descriptions are what another agent reads when it decides whether to call yours.</p>
</div>`,
  },
  {
    title: 'Agent Skills: Publishing Instructions AI Agents Can Load',
    slug: 'agent-skills-for-websites',
    helpCategory: 'agent-readiness',
    helpOrder: 50,
    metricKey: 'agent-skills-for-websites',
    excerpt:
      'Package how-to instructions for agents as SKILL.md files and list them in a well-known index. What we check and how to write a first skill.',
    content: `
<h2>What we check</h2>
<p>We look for <code>/.well-known/agent-skills/index.json</code>, the address in <a href="https://github.com/cloudflare/agent-skills-discovery-rfc">the draft of today</a>. It passes when it is JSON with a non-empty <code>skills</code> array whose first entry has a <code>name</code> string. Your report shows how many skills we found.</p>
<p>An index at the older address, <code>/.well-known/skills/index.json</code>, also passes.</p>

<h2>What an agent skill is</h2>
<p>A skill is a folder with a <code>SKILL.md</code> file: step-by-step instructions, and optionally scripts and reference files, that an agent loads when it needs to do one specific job. The format started at Anthropic and is now an open specification at agentskills.io, supported by a range of agent products.</p>
<p>An agent needs to know the same things as a new colleague: which endpoint to call first, which field is required, which error means "retry" and which means "stop". A skill gives them that context in a form they can follow.</p>

<h2>Write a first skill</h2>
<p>A <code>SKILL.md</code> starts with a short header, then instructions:</p>
<pre><code>---
name: create-invoice
description: Create and send an invoice with the Acme API. Use when the user asks to bill a customer.
---

# Create an invoice

1. Look up the customer with GET /v1/customers?email=...
2. If none exists, create one with POST /v1/customers.
3. Create the invoice with POST /v1/invoices, passing customer_id and line items.
4. Send it with POST /v1/invoices/{id}/send.

Amounts are in cents. A 409 response means the invoice was already sent.</code></pre>
<p>The <code>description</code> matters most. It is what an agent reads when it decides whether to load the skill, so say what the skill does and when to use it.</p>

<h2>Publish the index</h2>
<pre><code>{
  "$schema": "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
  "skills": [
    {
      "name": "create-invoice",
      "type": "skill-md",
      "description": "Create and send an invoice with the Acme API.",
      "url": "https://acme.com/skills/create-invoice/SKILL.md",
      "digest": "sha256:..."
    }
  ]
}</code></pre>
<p>This is version 0.2.0 of the draft. The <code>digest</code> is the SHA-256 of the file at <code>url</code>, and the draft requires it. Our check needs only the <code>name</code>. The draft can still change.</p>

<h2>Keep skills current</h2>
<p>A skill that names a renamed endpoint is worse than no skill, because the agent trusts it. Publish skills from the same pipeline as your API docs, so they change when the API does.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Take your best "getting started with our API" page and turn it into one <code>SKILL.md</code>. Then give it to an agent with no other context and ask it to do the task. Where the agent gets stuck is what the skill needs to say.</p>
</div>`,
  },
  {
    title: 'webMCP: Letting Browser Agents Call Your Page Actions Directly',
    slug: 'what-is-webmcp',
    helpCategory: 'agent-readiness',
    helpOrder: 60,
    metricKey: 'what-is-webmcp',
    excerpt:
      'Register your page actions as tools a browser agent can call, instead of making it guess at buttons. What we detect, and a limit of our check.',
    content: `
<h2>What we check</h2>
<p>We read the HTML of the page you scanned and look at its script tags. The check passes when either:</p>
<ul>
<li>a script's <code>type</code> attribute contains <code>webmcp</code>, or</li>
<li>an inline script that the browser would run calls <code>document.modelContext</code> or <code>window.toolManager</code>. The older name <code>navigator.modelContext</code> also passes</li>
</ul>
<p>We ignore scripts that browsers never execute, such as <code>type="text/plain"</code> code samples on documentation pages. A page that only writes about webMCP does not pass.</p>

<h2>One limit to know about</h2>
<p>We only read inline scripts. If your tool registration lives in a bundled file loaded with <code>&lt;script src="..."&gt;</code>, we cannot see it, and the check reports "not detected" even though agents in the browser would find your tools. If you have implemented webMCP that way, the report is wrong for your site. A small inline registration, or a script tag with a webMCP type, makes it visible to us.</p>

<h2>What webMCP is</h2>
<p>A browser agent normally uses a site the way a person does: it reads the screen, clicks, types, and hopes the button it clicked was the right one. webMCP lets the page hand the agent a list of functions instead, such as "search products" or "add to cart", each with a description and typed inputs. The agent calls the function and gets a structured result back.</p>
<p>webMCP is an experiment in Chrome and Edge. Both run an origin trial. It is a draft from the W3C Web Machine Learning Community Group. The names in the API still change: the <a href="https://developer.chrome.com/docs/ai/webmcp/imperative-api">Chrome guide</a> writes <code>document.modelContext</code>, and <a href="https://webmachinelearning.github.io/webmcp/">the newest draft</a> writes <code>window.toolManager</code>. Follow the Chrome guide of today.</p>

<h2>What a registration looks like</h2>
<p>This example uses the name in the Chrome guide.</p>
<pre><code>&lt;script&gt;
  if ('modelContext' in document) {
    document.modelContext.registerTool({
      name: 'search_products',
      description: 'Search the catalog by keyword. Returns up to 20 products.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
      async execute({ query }) {
        const res = await fetch('/api/search?q=' + encodeURIComponent(query));
        return await res.json();
      },
    });
  }
&lt;/script&gt;</code></pre>
<p>The feature check matters. Browsers without webMCP skip the block, and your page works as before.</p>

<h2>Should you add it now?</h2>
<p>For most sites, it is early. Few agents can use webMCP today. It pays off first for sites with multi-step flows where agents often fail: booking, configurators, long forms and checkout.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Register your single most-used action, usually search, and keep the tool calling the same API your UI already uses. One well-described tool is more useful than ten vague ones.</p>
</div>`,
  },
  {
    title: 'NLWeb: Answering Natural-Language Questions at /ask',
    slug: 'what-is-nlweb',
    helpCategory: 'agent-readiness',
    helpOrder: 70,
    metricKey: 'what-is-nlweb',
    excerpt:
      'A conversational endpoint that answers questions from your schema.org data. The exact request we send and the response shape we accept.',
    content: `
<h2>What we check</h2>
<p>We send one request to your site's <code>/ask</code> path:</p>
<pre><code>POST /ask
Content-Type: application/json
Accept: application/json

{"query": "what is this site about"}</code></pre>
<p>The check passes when the response is a 2xx, is not HTML, parses as JSON, contains schema.org <code>"@type"</code> entries, and either has a <code>results</code> or <code>items</code> array or is itself a typed object. A catch-all route that answers 200 with your homepage does not pass.</p>

<h2>What NLWeb is</h2>
<p>NLWeb is an open project Microsoft introduced in 2025. It gives a site a question-answering endpoint: an agent asks in plain language, and the site answers with structured results drawn from its own schema.org data, instead of the agent reading page by page. An NLWeb instance can also act as an MCP server, so the same setup serves conversational agents and tool-calling clients.</p>

<h2>Who it suits</h2>
<p>NLWeb is more work than the other standards in this section. You need a pipeline that indexes your content and a model to answer questions from it. It makes most sense for large catalogs that change often, such as listings, events, recipes or inventory, where answers have to come from live data. A small marketing site gets little from it.</p>

<h2>How to set it up</h2>
<ol>
<li>Make sure your pages already carry good schema.org markup. NLWeb answers from that data, so gaps there become gaps in answers.</li>
<li>Deploy the open-source NLWeb implementation, or a managed service that hosts the pipeline for you.</li>
<li>Expose it at <code>/ask</code> on your main domain and accept POST requests with a JSON body.</li>
<li>Return results as schema.org objects, each with an <code>@type</code>.</li>
</ol>

<h2>Test it</h2>
<pre><code>curl -s -X POST https://yoursite.com/ask \\
  -H "Content-Type: application/json" -H "Accept: application/json" \\
  -d '{"query": "what is this site about"}'</code></pre>
<p>You should see JSON with a results array and <code>"@type"</code> values, not an HTML page.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Before deciding on NLWeb, check your schema.org coverage in the Schema Markup part of your report. If your pages have little structured data, add it first, because NLWeb answers from it. It is also useful for Google's rich results.</p>
</div>`,
  },
  {
    title: 'UCP: Letting AI Shopping Agents Buy From Your Store',
    slug: 'ucp-universal-commerce-protocol',
    helpCategory: 'agent-readiness',
    helpOrder: 80,
    metricKey: 'ucp-universal-commerce-protocol',
    excerpt:
      'The Universal Commerce Protocol manifest that lets shopping agents find your products and check out. What we check and the fastest way to publish one.',
    content: `
<h2>What we check</h2>
<p>We fetch <code>/.well-known/ucp</code>. It passes when the response is JSON with a <code>version</code> string and at least one of <code>services</code>, <code>capabilities</code> or <code>payment</code>.</p>

<h2>What UCP is</h2>
<p>UCP, the Universal Commerce Protocol, is an open standard for agent-led shopping that Google launched in January 2026 with large retailers and commerce platforms. The manifest tells a shopping agent what your store supports: product discovery, carts, checkout, order status, and how payment works. <a href="https://developers.google.com/merchant/ucp">Google uses it</a> for AI Mode and Gemini. ChatGPT has its own way: <a href="https://developers.openai.com/commerce/guides/overview">a product feed</a>. Without UCP, your products can still appear in AI answers.</p>
<p>If you do not sell products online, this check does not apply to you.</p>

<h2>How to publish a manifest</h2>
<p>Start with your platform. Several commerce platforms generate and host the UCP manifest for merchants, and some turn it on by default, so you may only need to enable a setting or connect a sales channel. Merchants on other platforms can usually join through Google Merchant Center.</p>
<p>If you run a custom store, you publish the manifest yourself and implement the endpoints it declares. The manifest carries a dated <code>version</code> and describes your services and capabilities in reverse-domain notation. Follow the UCP specification for the exact schema. A manifest that declares capabilities your store does not actually implement is worse than none, because agents will try to use them.</p>

<h2>Common reasons it fails</h2>
<ul>
<li>The path redirects to your storefront homepage.</li>
<li>The manifest exists but has no <code>version</code> field.</li>
<li>Bot protection on the store blocks requests that do not come from a known browser. Shopping agents hit the same wall.</li>
</ul>

<h2>Keep it in step with your store</h2>
<p>Treat the manifest as part of your checkout. When you add a payment method or retire a capability, update the manifest in the same release.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Search your commerce platform's admin and docs for "UCP" or "agentic commerce" before building anything. On the largest platforms this is a setting, not a project.</p>
</div>`,
  },
  {
    title: 'x402: Letting AI Agents Pay for Your Content or API',
    slug: 'x402-micropayments-for-agents',
    helpCategory: 'agent-readiness',
    helpOrder: 90,
    metricKey: 'x402-micropayments-for-agents',
    excerpt:
      'HTTP 402 payments for agents: how the flow works, the discovery manifest we check for, and what you need to charge per request.',
    content: `
<h2>What we check</h2>
<p>We fetch <code>/.well-known/x402.json</code>. It passes when the response is JSON and has any of: an <code>x402Version</code> (or <code>x402_version</code>) field, a non-empty <code>resources</code> array, or an <code>accepts</code> array. The idea is that an agent sees which of your resources it can pay for. The x402 documentation does not name this file, so it is not a part of the protocol. The 402 answer of your server is.</p>

<h2>How x402 works</h2>
<p>HTTP has had a status code for "Payment Required", 402, since 1997, but nothing standard said what came next. x402 fills that in:</p>
<ol>
<li>An agent requests a paid resource.</li>
<li>Your server answers <code>402 Payment Required</code> with the price and payment instructions.</li>
<li>The agent pays, typically in a stablecoin, and retries the request with proof of payment.</li>
<li>Your server verifies the payment and returns the resource.</li>
</ol>
<p>There is no account, API key or sign-up step. Coinbase open-sourced the protocol in 2025, and several CDNs and payment providers now offer it as a feature.</p>

<h2>Who it suits</h2>
<p>x402 fits anything you would sell per request: API calls, datasets, reports, or premium content. If your content is free, or you sell subscriptions to people rather than requests to machines, you do not need it.</p>

<h2>What you need</h2>
<ul>
<li>A price for each payable route.</li>
<li>A 402 response on those routes that carries the payment details, instead of a generic paywall page or login redirect.</li>
<li>Payment verification when the agent retries. A facilitator service can handle the on-chain part for you.</li>
<li>Optional: a list at <code>/.well-known/x402.json</code>. Our check looks for it.</li>
</ul>
<p>A manifest entry describes each resource and what you accept for it:</p>
<pre><code>{
  "x402Version": 1,
  "resources": [
    {
      "resource": "https://api.acme.com/v1/reports",
      "description": "One market report, JSON.",
      "accepts": [
        { "scheme": "exact", "network": "base", "maxAmountRequired": "50000", "payTo": "0xYourAddress" }
      ]
    }
  ]
}</code></pre>
<p>Check the x402 specification for the current field names before you publish. The protocol is young and its schema has changed between versions.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If you already protect an endpoint with an API key, put x402 in front of that one endpoint first. It is a payment layer in front of an API you already have, and you can learn what agents will pay before pricing anything else.</p>
</div>`,
  },
  {
    title: 'AI Usage Preferences: Telling AI Systems How They May Use Your Content',
    slug: 'ai-usage-preferences-content-signals',
    helpCategory: 'agent-readiness',
    helpOrder: 100,
    metricKey: 'ai-usage-preferences-content-signals',
    excerpt:
      'Content-Signal lines in robots.txt say yes or no to search, AI answers and AI training. What we check, where the line goes, and the mistake most sites make.',
    content: `
<h2>What we check</h2>
<p>We read your robots.txt and look for <code>Content-Signal</code> lines. A line looks like this:</p>
<pre><code>User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /</code></pre>
<p>Each key takes <code>yes</code> or <code>no</code>:</p>
<ul>
<li><code>search</code>: building a search index and showing your pages in search results.</li>
<li><code>ai-input</code>: giving your page to an AI model so it can answer a question, as ChatGPT search and Perplexity do.</li>
<li><code>ai-train</code>: training or fine-tuning a model on your content.</li>
</ul>
<p>A key you leave out means you state no preference for that use. We also read the IETF draft form, <code>Content-Usage: train-ai=n</code>, and count it the same way.</p>
<p>This check does not change your score. Crawlers follow these signals by choice, and the standard is still a draft, so we report it and do not reward or punish it.</p>

<h2>Where the line goes</h2>
<p>A <code>Content-Signal</code> line belongs to the <code>User-agent</code> group above it. Two placement mistakes are common.</p>
<p>First, a crawler with its own group does not read the <code>User-agent: *</code> group. If your file has a <code>User-agent: GPTBot</code> group, GPTBot ignores the signal under <code>*</code>. Copy the line into that group too.</p>
<p>Second, never put the line between two <code>User-agent</code> lines:</p>
<pre><code>User-agent: GPTBot
Content-Signal: ai-train=no
User-agent: Googlebot
Disallow: /private</code></pre>
<p>Google reads GPTBot and Googlebot as one group here, so both are kept out of <code>/private</code>. Some other parsers end the group at the <code>Content-Signal</code> line and let GPTBot in. Put the line after the last <code>Allow</code> or <code>Disallow</code> rule of its group and the problem goes away.</p>

<h2>Our default, and why</h2>
<p>The robots.txt fix file in your report adds <code>search=yes, ai-input=yes, ai-train=no</code>. GenReady exists to help AI systems cite you. <code>ai-input=no</code> asks AI answer engines not to use your page, and that works against being cited. Training is a separate decision, so the default says no. Change it to <code>yes</code> if you want your content in training data.</p>
<p>If <code>ai-input=yes</code> while robots.txt blocks a crawler that fetches pages for AI answers, such as PerplexityBot or ChatGPT-User, the two rules contradict each other. We flag that.</p>

<h2>Cloudflare</h2>
<p>If Cloudflare manages your robots.txt, it adds its own block at the top of the file, with its own <code>Content-signal</code> line. You cannot change that block by editing the file on your server. Change the signals in the Cloudflare dashboard, in the managed robots.txt setting. Our fix file leaves the block alone and tells you so.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Open your robots.txt and search for <code>User-agent</code>. Every group that names an AI crawler and does not block it completely needs its own <code>Content-Signal</code> line.</p>
</div>`,
  },
];
