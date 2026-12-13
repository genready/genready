/**
 * "Using GenReady" help articles: how the product itself works, as opposed to
 * what the report measures.
 *
 * Plan limits live in shared/plans.ts and change, so these articles describe
 * what each feature does and send readers to /pricing for the numbers. Do not
 * copy limits into this text; nothing would keep them in sync.
 */
import type { SeedArticle } from './help-articles';

export const usingGenreadyArticles: SeedArticle[] = [
  {
    title: 'Adding and Verifying Your Domain',
    slug: 'adding-and-verifying-your-domain',
    helpCategory: 'using-genready',
    helpOrder: 10,
    metricKey: 'adding-and-verifying-your-domain',
    excerpt:
      'Prove you own a site with a DNS record, a meta tag or a file, then run site-wide analyses and track its score over time.',
    content: `
<h2>Why verify a domain</h2>
<p>Anyone can scan a single page. Adding and verifying a domain unlocks the features that work across a whole site: site-wide analyses that crawl many pages at once, a score history for the domain, and grouped issues that show which problems repeat across pages. Verification proves the site is yours before we crawl it on your behalf.</p>
<p>Monitored domains are part of the paid plans. The number you can add depends on your plan; see the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>Add the domain</h2>
<ol>
<li>Open <a href="/domains">Your sites</a> and add the domain, for example <code>example.com</code>.</li>
<li>Pick a verification method. Each gives you a token that is unique to your account.</li>
<li>Put the token in place, then click <strong>Verify now</strong>.</li>
</ol>

<h2>The three verification methods</h2>
<table>
<thead><tr><th>Method</th><th>What to add</th><th>Best when</th></tr></thead>
<tbody>
<tr><td>DNS TXT record</td><td>A TXT record on the domain with the value <code>genready-verification=YOUR_TOKEN</code></td><td>You manage DNS. It keeps working through site redesigns.</td></tr>
<tr><td>HTML meta tag</td><td><code>&lt;meta name="genready-site-verification" content="YOUR_TOKEN"&gt;</code> in your homepage's <code>&lt;head&gt;</code></td><td>You can edit your site's template but not DNS.</td></tr>
<tr><td>File upload</td><td>A file at <code>/.well-known/genready-YOUR_TOKEN.txt</code> whose only content is the token</td><td>You can upload files to your web root.</td></tr>
</tbody>
</table>

<h2>If verification fails</h2>
<p>The message "Could not verify. Double-check placement and try again." means we looked and did not find the exact token. The usual causes:</p>
<ul>
<li>DNS has not propagated yet. New TXT records can take from a few minutes to a few hours to become visible. Wait, then try again.</li>
<li>The meta tag was added to a page other than the homepage, or it is injected by JavaScript after the page loads. We read the HTML your server sends, so the tag has to be in it.</li>
<li>The file has extra content, such as an HTML wrapper added by a CMS, or it sits at a different path. It must contain the token and nothing else, and be served over HTTPS.</li>
<li>A firewall or bot-protection rule blocks our request. Allow it for the verification path, or use the DNS method, which does not touch your web server.</li>
</ul>
<p>Leave the record, tag or file in place after verifying. We recheck ownership from time to time.</p>

<h2>After verification</h2>
<p>Click <strong>Analyze a full site</strong> on the domain's dashboard to crawl it. Your plan sets how many pages one analysis can cover. The dashboard then shows the site's score, which issues affect the most pages, and how the score moves between analyses.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>If you can reach your DNS settings, use the TXT record. It survives theme changes and redeploys that silently drop a meta tag or a file.</p>
</div>`,
  },
  {
    title: 'Scheduled Scans: Monitoring Pages Automatically',
    slug: 'scheduled-scans',
    helpCategory: 'using-genready',
    helpOrder: 20,
    metricKey: 'scheduled-scans',
    excerpt:
      'Rescan important pages daily, weekly or monthly so you see when a deploy, a CMS change or a new firewall rule hurts your AI readiness.',
    content: `
<h2>What scheduled scans do</h2>
<p>A scheduled scan reruns the analysis of one page on a fixed cadence. Each run produces a normal report, so you can compare results over time and spot the day something changed.</p>
<p>AI readiness breaks quietly. A redesign moves content behind JavaScript, a security plugin starts blocking GPTBot, a CMS update drops your schema markup. None of these produce an error you would notice. A scheduled scan catches them within one cycle.</p>

<h2>Set one up</h2>
<ol>
<li>Open <a href="/scheduled-scans">Scheduled scans</a> and click <strong>Add scheduled scan</strong>.</li>
<li>Enter the page URL.</li>
<li>Choose a cadence: daily, weekly or monthly.</li>
</ol>
<p>Scheduled scans are part of the paid plans, and each plan includes a set number of scan slots. See the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>When scans run</h2>
<table>
<thead><tr><th>Cadence</th><th>Next run</th></tr></thead>
<tbody>
<tr><td>Daily</td><td>Every day at midnight UTC</td></tr>
<tr><td>Weekly</td><td>Seven days after the previous run</td></tr>
<tr><td>Monthly</td><td>Same time one calendar month after the previous run</td></tr>
</tbody>
</table>

<h2>Which pages to schedule</h2>
<p>Pick the pages you most want AI engines to cite, and the templates the rest of your site is built from:</p>
<ul>
<li>your homepage and main product or pricing page,</li>
<li>one representative article or docs page per template,</li>
<li>any page that has lost visibility before.</li>
</ul>
<p>Scanning one page per template tells you about every page that uses it, which covers far more of your site than the number of slots suggests.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Schedule a daily scan of your homepage. Deploys and plugin updates break it more often than any other page, and a daily scan finds out the next morning.</p>
</div>`,
  },
  {
    title: 'Using the GenReady API and MCP Server',
    slug: 'genready-api-and-mcp',
    helpCategory: 'using-genready',
    helpOrder: 30,
    metricKey: 'genready-api-and-mcp',
    excerpt:
      'Run scans from your own code with an API key, or connect an AI assistant to GenReady through MCP. How to get started with each.',
    content: `
<h2>Two ways to use GenReady outside the website</h2>
<p>The REST API is for your own code: CI checks, internal dashboards, client reporting. The MCP server is for AI assistants: connect one, and it can scan pages and read reports for you in a conversation.</p>
<p>MCP tools call the same API with your own credentials, so both count against your plan's monthly API allowance. See the <a href="/pricing">pricing page</a> for current limits.</p>

<h2>The REST API</h2>
<ol>
<li>Create a key on the <a href="/api-keys">API keys</a> page. Keys start with <code>gr_live_</code>. Copy it when it is shown, because it is not shown again.</li>
<li>Send it as a Bearer token on every request.</li>
<li>Start an analysis, then poll its status until the report is ready.</li>
</ol>
<pre><code>curl -X POST https://genready.ai/api/v1/analyze \\
  -H "Authorization: Bearer gr_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com/page"}'</code></pre>
<p>The response includes a <code>statusUrl</code> to poll and a <code>reportUrl</code> for the finished report. If you would rather not poll, add a webhook on the API keys page and we notify you when an analysis completes.</p>
<p>The full reference, with every endpoint and response field, is in the <a href="/docs/api">API documentation</a>.</p>

<h2>The MCP server</h2>
<p>GenReady runs a remote MCP server at <code>https://genready.ai/mcp</code>. There is nothing to install. Coding agents connect with an API key. For example, in Claude Code:</p>
<pre><code>claude mcp add --transport http genready https://genready.ai/mcp \\
  --header "Authorization: Bearer gr_live_YOUR_API_KEY"</code></pre>
<p>If you want the assistant to read site-wide fix plans, enable <strong>Read site data</strong> when you create the key. Connector-style clients such as claude.ai use OAuth instead: they ask you to sign in to GenReady and approve access, and you never paste a key. The <a href="/docs/mcp">MCP documentation</a> covers each client and lists every tool the server offers.</p>

<h2>Keeping keys safe</h2>
<ul>
<li>Store keys in environment variables or a secret manager, never in code you commit.</li>
<li>Use one key per integration, with a clear name, so you can revoke one without breaking the others.</li>
<li>If a key may have been exposed, revoke it. It stops working immediately. Rotating instead gives you a new key and keeps the old one working for 24 hours, so you can update your integrations without downtime.</li>
</ul>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Add a GenReady scan of your homepage to your deploy pipeline and fail the build if the score drops sharply. You find out about a regression before your visitors or an AI crawler do.</p>
</div>`,
  },
  {
    title: 'Connect Google Search Console',
    slug: 'connect-google-search-console',
    helpCategory: 'using-genready',
    helpOrder: 40,
    metricKey: 'connect-google-search-console',
    excerpt:
      'Connect Google Search Console to see how often Google shows your site in AI answers, and to verify a domain you own.',
    content: `
<h2>What the connection does</h2>
<p>GenReady reads clicks and impressions from your Search Console account. You see how often Google shows your site in AI answers and in web search. GenReady can also use the connection to verify a domain.</p>
<p>The access is read-only. GenReady cannot change anything in Search Console.</p>

<h2>Connect your Google account</h2>
<ol>
<li>Open the <a href="/domains">Domains</a> page.</li>
<li>Click <strong>Connect Google Search Console</strong>.</li>
<li>Pick the Google account that owns your Search Console properties.</li>
<li>On the Google screen, tick the box for Search Console data, then click <strong>Continue</strong>.</li>
<li>Wait until Google sends you back to GenReady.</li>
</ol>
<p>The Domains page now lists the Search Console properties of that account. A property that matches one of your domains links to that domain automatically. A property that matches no domain stays in a separate list.</p>
<p>If you do not tick the box, GenReady shows the error "Google did not give access to Search Console data". Click <strong>Try again</strong> in the message and tick the box on the Google screen.</p>

<h2>What you see on the domain dashboard</h2>
<p>Open a domain. The <strong>Google Search</strong> section is above the issues.</p>
<table>
<thead><tr><th>Plan</th><th>What you see</th></tr></thead>
<tbody>
<tr><td>Free</td><td>Totals for the last 28 days: Google AI impressions and Google AI clicks.</td></tr>
<tr><td>Paid</td><td>The same totals, a daily chart of AI clicks, AI impressions and web clicks, and a before and after view for each fix. The view compares the 28 days before the fix with the days after it.</td></tr>
</tbody>
</table>
<p>On a paid plan, GenReady stores the daily totals of each domain. After you connect Google or add a domain, GenReady loads up to 16 months of daily totals in the background. For 1 site, this takes less than 1 minute. For 50 sites, it can take up to 5 minutes. Then reload the domain dashboard to see the chart. A daily job reads the last 7 days again. See the <a href="/pricing">pricing page</a> for the plans that include this.</p>
<p>The 28-day totals can be up to 12 hours old. Google reports AI data from 18 May 2026. Earlier days show no AI numbers.</p>

<h2>Verify a domain through Search Console</h2>
<p>You do not need a DNS record, a meta tag or a file. GenReady verifies a domain for you when your Google account is the Owner of a matching property.</p>
<ol>
<li>Add the domain on the <a href="/domains">Domains</a> page.</li>
<li>Connect the Google account that owns the matching property.</li>
<li>Look at the domain on the Domains page. Its status is verified.</li>
</ol>
<p>Only the Owner permission level counts. A user with a lower level, for example Full user, cannot verify the domain. Ask the Owner of the property to connect, or use a different method. See <a href="/help/adding-and-verifying-your-domain">Adding and Verifying Your Domain</a>.</p>
<p>Keep the Google account connected and keep Owner access. GenReady checks the access again from time to time.</p>
<p>A property that matches none of your domains appears in the list <strong>Not monitored yet</strong>. Click <strong>Add as domain</strong> to add it.</p>

<h2>Disconnect Google</h2>
<ol>
<li>Open the <a href="/domains">Domains</a> page.</li>
<li>Find the Google account in the Search Console list.</li>
<li>Click <strong>Disconnect</strong>.</li>
<li>Confirm in the dialog.</li>
</ol>
<p>GenReady deletes the connection, the property list and the stored daily numbers. GenReady also revokes its access at Google. If another connection of yours uses the same Google permission, GenReady keeps that permission active.</p>
<p>Your domains and their reports stay. A domain that you verified only through this account is no longer verified. Verify it again with a different method.</p>
<p>If your paid plan ends, GenReady deletes the stored daily numbers after 90 days.</p>

<h2>Messages you can see</h2>
<table>
<thead><tr><th>Message</th><th>What it means</th><th>What to do</th></tr></thead>
<tbody>
<tr><td>Google Search Console is not configured.</td><td>GenReady has no Google connection set up on its side. There is no <strong>Connect</strong> button.</td><td>You cannot fix this. Contact <a href="/support">support</a>.</td></tr>
<tr><td>Could not load Google data. Try again later.</td><td>Google did not return the numbers.</td><td>Wait a few minutes. Reload the page.</td></tr>
<tr><td>The <strong>Reconnect</strong> button</td><td>Google access for the account ended. You removed it at Google, or Google ended it.</td><td>Click <strong>Reconnect</strong> and allow access again.</td></tr>
<tr><td>No Search Console property matches this domain.</td><td>The connected account has no property for this domain.</td><td>Add the site in Search Console. Or connect the account that has it.</td></tr>
</tbody>
</table>`,
  },
  {
    title: 'Regression Email Alerts',
    slug: 'regression-email-alerts',
    helpCategory: 'using-genready',
    helpOrder: 50,
    metricKey: 'regression-email-alerts',
    excerpt:
      'GenReady emails you when a serious problem that you fixed comes back. See which scans send the email, what it contains and how to turn it off.',
    content: `
<h2>What a regression is</h2>
<p>A regression is a problem that was gone and came back. For example, you unblock GPTBot. A later plugin update blocks it again.</p>
<p>The fix is lost, and nothing shows an error. The regression email tells you when the next scan finds it.</p>

<h2>Which scans send the email</h2>
<p>Two kinds of scan send the email:</p>
<ul>
<li>A <a href="/help/scheduled-scans">scheduled scan</a> of one page.</li>
<li>A full check of a site. Pro, Studio and Agency plans include one each week.</li>
</ul>
<p>A single-page scan that you start by hand sends no email. A re-scan of a few pages sends none either. You already see the result on the screen.</p>

<h2>What the email contains</h2>
<p>The email lists only problems with the severity critical or high. A problem with a lower severity never starts an email.</p>
<p>The email names each problem. It links to the report or to the site dashboard. A scan sends 1 email at most. If a scan finds 7 problems that came back, all 7 are in that 1 email.</p>
<p>GenReady sends no email when the cause is a change in how GenReady scores. A new version of a rule can find a problem that the old version missed. Your site did not change, so there is no email. GenReady never sends this email for rules that an AI model judges. It also never sends it for loading speed, because the speed of a page changes from one scan to the next.</p>

<h2>Turn the email off</h2>
<p>Use one of two ways:</p>
<ul>
<li>Click <strong>Unsubscribe</strong> at the bottom of the email. On the page that opens, click <strong>Turn off regression alerts</strong>. You do not need to sign in.</li>
<li>Open <a href="/profile/account">Account settings</a>. Turn off <strong>Email me when a fix stops working</strong>.</li>
</ul>
<p>To turn the alerts on again, use the same switch in Account settings.</p>

<h2>Which plans have it</h2>
<p>Regression email alerts are part of the Pro, Studio and Agency plans. A Free account does not get the email. See the <a href="/pricing">pricing page</a> for the plans.</p>

<div class="tip">
<h3>💡 Quick win</h3>
<p>Schedule a daily scan of your homepage. A daily scan finds a regression within 1 day.</p>
</div>`,
  },
];
