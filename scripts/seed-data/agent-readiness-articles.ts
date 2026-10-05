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
<p>Agents find out what a site can do by fetching a small number of known files and endpoints. We check eight of them on every scan:</p>
<table>
<thead><tr><th>Standard</th><th>What we fetch</th><th>Who it is for</th></tr></thead>
<tbody>
<tr><td>Markdown for Agents</td><td>Your page, with <code>Accept: text/markdown</code></td><td>Any site with content worth reading</td></tr>
<tr><td>MCP Server Card</td><td><code>/.well-known/mcp/server-card.json</code></td><td>Products that run an MCP server</td></tr>
<tr><td>A2A Agent Card</td><td><code>/.well-known/agent-card.json</code></td><td>Products that run their own agent</td></tr>
<tr><td>Agent Skills</td><td><code>/.well-known/skills/index.json</code></td><td>Products with an API or a workflow to teach</td></tr>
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
<p>For a content site or blog, start with Markdown for Agents. It is often a setting in your CDN or docs platform.</p>
<p>For a SaaS product with an API, publish an Agent Skills index first, then an MCP server card if you already run an MCP server.</p>
<p>For an online store, look at UCP. Most large commerce platforms can generate the manifest for you. If you sell data or API access per request, look at x402.</p>
<p>Publish one standard at a time and rescan after each. They live at separate paths and do not depend on each other.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Run <code>curl -sI -H "Accept: text/markdown" https://yoursite.com/</code>. If the <code>content-type</code> line says <code>text/markdown</code>, you already pass one check. If it says <code>text/html</code>, start with the Markdown for Agents article.</p>
</div>`,
  },
  {
    title: 'Markdown for Agents: Serving text/markdown Through Content Negotiation',
    slug: 'markdown-content-negotiation',
    helpCategory: 'agent-readiness',
    helpOrder: 20,
    metricKey: 'markdown-content-negotiation',
    excerpt:
      'Serve the same URL as Markdown when an agent asks for it. What we check, how to set it up, and the caching header people forget.',
    content: `
<h2>What we check</h2>
<p>We request the page you scanned a second time, with the header <code>Accept: text/markdown</code>. The check passes when the response is a 2xx and its <code>Content-Type</code> starts with <code>text/markdown</code>.</p>
<p>A page that ignores the header and returns HTML does not pass, even with a 200 status. Neither does a response that contains Markdown but declares <code>text/plain</code> or <code>text/html</code>. We cache the result per path, because sites often support this on their docs and not on their marketing pages.</p>

<h2>Why agents want it</h2>
<p>An agent pays for every token it reads. A typical HTML page is mostly navigation, scripts, class names and footer links, and the article itself is a small share of the bytes. The same content as Markdown is a fraction of the size, and the agent is less likely to quote something from your cookie banner.</p>
<p>Content negotiation is the way HTTP has always handled this: one URL, several formats, and the client says which one it wants. Browsers keep sending <code>Accept: text/html</code> and keep getting your normal page.</p>

<h2>How to set it up</h2>
<p>Check your platform before writing code. Some CDNs and documentation platforms can convert pages to Markdown with a setting, and several docs platforms serve Markdown already.</p>
<p>If you build it yourself:</p>
<ol>
<li>Detect <code>text/markdown</code> in the request's <code>Accept</code> header.</li>
<li>Return the page's main content as Markdown: the title, the body, headings, lists, tables and links. Leave out navigation, footers and widgets.</li>
<li>Set <code>Content-Type: text/markdown; charset=utf-8</code>.</li>
<li>Set <code>Vary: Accept</code> on both the HTML and the Markdown response.</li>
</ol>
<p>The last step is the one people forget. Without <code>Vary: Accept</code>, a CDN can cache the Markdown version and serve it to the next human visitor, or cache the HTML and serve it to every agent.</p>
<p>If your content is stored as HTML, convert it at publish time and store the Markdown next to it. Converting on every request works too, but costs CPU on each agent visit.</p>

<h2>Test it</h2>
<pre><code>curl -s -D - -o /dev/null -H "Accept: text/markdown" https://yoursite.com/some-page
# look for:  content-type: text/markdown
#            vary: Accept</code></pre>
<p>Then request the same URL without the header and confirm you still get HTML.</p>

<h2>How it relates to llms.txt</h2>
<p>They work together. llms.txt is an index that tells an agent which pages matter, and its links should point at Markdown versions. Content negotiation lets you serve that Markdown at the page's own URL instead of a separate <code>.md</code> path. See the llms.txt article for how the two connect.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Start with the pages agents are most likely to fetch: docs, pricing, and your top articles. You pass the check for any page you scan that supports it, so you do not need full coverage on day one.</p>
</div>`,
  },
  {
    title: 'MCP Server Card: Letting AI Clients Discover Your MCP Server',
    slug: 'mcp-server-cards-explained',
    helpCategory: 'agent-readiness',
    helpOrder: 30,
    metricKey: 'mcp-server-cards-explained',
    excerpt:
      'The well-known JSON file that tells AI clients your MCP server exists and how to connect. Paths, required fields, and common mistakes.',
    content: `
<h2>What we check</h2>
<p>We look for an MCP server card at three paths, in this order, and the first valid one wins:</p>
<ol>
<li><code>/.well-known/mcp/server-card.json</code></li>
<li><code>/.well-known/mcp.json</code></li>
<li><code>/.well-known/mcp</code></li>
</ol>
<p>A card counts as valid when it is JSON (not HTML), has a <code>name</code> string, and has at least one of <code>transport</code>, <code>endpoint</code>, <code>url</code>, <code>protocolVersion</code> or <code>capabilities</code>. Those are the fields a client needs to connect.</p>
<p>When we find a card, we also check <code>/.well-known/oauth-authorization-server</code> for OAuth discovery metadata (RFC 8414). That shows up as a detail in your report and does not affect the score.</p>

<h2>What an MCP server card is for</h2>
<p>MCP, the Model Context Protocol, is how AI clients such as Claude connect to outside tools and data. If your product runs an MCP server, the card lets a client find it from your domain alone. Without one, each user has to find your server URL in your docs and paste it into their client's settings.</p>
<p>The card only announces the server. It is not the server. If you do not run an MCP server, this check is not for you, and missing it costs you nothing.</p>

<h2>A minimal card</h2>
<pre><code>{
  "name": "Acme Widgets",
  "description": "Search the Acme catalog and check order status.",
  "version": "1.0.0",
  "protocolVersion": "2025-06-18",
  "transport": "streamable-http",
  "endpoint": "https://acme.com/mcp"
}</code></pre>
<p>This is the shape our check recognises. The server card format is still being standardised in the MCP project, so check the current MCP specification for the full field list and add authentication details if your server needs them.</p>

<h2>Common reasons it fails</h2>
<ul>
<li>The path returns your SPA's HTML shell with a 200 status. We reject any HTML content type.</li>
<li>The file contains invalid JSON, often a trailing comma.</li>
<li>The card has a name but no endpoint, URL or transport, so a client would have nothing to connect to.</li>
<li>The file sits behind a login, a bot challenge, or a firewall rule that blocks unfamiliar user agents.</li>
</ul>

<h2>Test it</h2>
<pre><code>curl -s -D - https://yoursite.com/.well-known/mcp/server-card.json
# expect: a 200, content-type: application/json, and your card</code></pre>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If your MCP server is already running, the card is a static JSON file. Publish it at the primary path. If you already serve <code>/.well-known/mcp.json</code>, copy it to the primary path as well so newer clients find it first.</p>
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
<p>We fetch <code>/.well-known/skills/index.json</code>. It passes when it is JSON with a non-empty <code>skills</code> array whose first entry has a <code>name</code> string. Your report shows how many skills we found.</p>

<h2>What an agent skill is</h2>
<p>A skill is a folder with a <code>SKILL.md</code> file: step-by-step instructions, and optionally scripts and reference files, that an agent loads when it needs to do one specific job. The format started at Anthropic and is now an open specification at agentskills.io, supported by a range of agent products.</p>
<p>Agents usually fail at a product for the reason a new hire does. They lack the context: which endpoint to call first, which field is required, which error means "retry" and which means "stop". A skill gives them that context in a form they can follow.</p>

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
  "skills": [
    {
      "name": "create-invoice",
      "description": "Create and send an invoice with the Acme API.",
      "url": "https://acme.com/skills/create-invoice/SKILL.md"
    }
  ]
}</code></pre>
<p>The well-known index is a convention that is still settling, and the field that points at each skill's files varies between implementations. We only require <code>name</code> on each entry. Include a description and a link so an agent can do something with it.</p>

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
<li>an inline script that the browser would run calls <code>navigator.modelContext.</code></li>
</ul>
<p>We ignore scripts that browsers never execute, such as <code>type="text/plain"</code> code samples on documentation pages. A page that only writes about webMCP does not pass.</p>

<h2>One limit to know about</h2>
<p>We only read inline scripts. If your tool registration lives in a bundled file loaded with <code>&lt;script src="..."&gt;</code>, we cannot see it, and the check reports "not detected" even though agents in the browser would find your tools. If you have implemented webMCP that way, the report is wrong for your site. A small inline registration, or a script tag with a webMCP type, makes it visible to us.</p>

<h2>What webMCP is</h2>
<p>A browser agent normally uses a site the way a person does: it reads the screen, clicks, types, and hopes the button it clicked was the right one. webMCP lets the page hand the agent a list of functions instead, such as "search products" or "add to cart", each with a description and typed inputs. The agent calls the function and gets a structured result back.</p>
<p>The API lives at <code>navigator.modelContext</code>. It is a draft from the W3C Web Machine Learning Community Group, written by engineers at Google and Microsoft, and has been available in Chrome through an origin trial. The shape of the API can still change, so check the current explainer before you build on it.</p>

<h2>What a registration looks like</h2>
<pre><code>&lt;script&gt;
  if ('modelContext' in navigator) {
    navigator.modelContext.registerTool({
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
<p>NLWeb is an open project Microsoft introduced in 2025. It gives a site a question-answering endpoint: an agent asks in plain language, and the site answers with structured results drawn from its own schema.org data, instead of the agent scraping pages and guessing. An NLWeb instance can also act as an MCP server, so the same setup serves conversational agents and tool-calling clients.</p>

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
<p>Before deciding on NLWeb, check your schema.org coverage in the Schema Markup part of your report. If your pages have little structured data, fixing that helps AI search today and is the groundwork NLWeb needs anyway.</p>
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
<p>UCP, the Universal Commerce Protocol, is an open standard for agent-led shopping that Google launched in January 2026 with large retailers and commerce platforms. The manifest tells a shopping agent what your store supports: product discovery, carts, checkout, order status, and how payment works. With it, an agent in an AI shopping surface can find a product in your catalog and complete the order.</p>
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
<p>We fetch <code>/.well-known/x402.json</code>. It passes when the response is JSON and has any of: an <code>x402Version</code> (or <code>x402_version</code>) field, a non-empty <code>resources</code> array, or an <code>accepts</code> array. The manifest is how an agent learns which of your resources it can pay for, without probing every URL.</p>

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
<li>The discovery manifest at <code>/.well-known/x402.json</code>.</li>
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
