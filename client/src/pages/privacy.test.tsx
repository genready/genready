import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { LOST_PLAN_DAYS, PAGE_ROWS_KEPT_DAYS, TOTALS_KEPT_MONTHS } from '@shared/aiBots';
import { ANSWER_TEXT_RETENTION_DAYS } from '@shared/aiTracking';
import Privacy from './privacy';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const html = renderToString(
  <Router ssrPath="/privacy">
    <Privacy />
  </Router>,
).replace(/<!-- -->/g, '');
const thirdParties = html.slice(
  html.indexOf('5. Third-party services'),
  html.indexOf('6. International'),
);

describe('Privacy policy', () => {
  it('names the mark of our own browsers, the MCP calls and the server errors', () => {
    expect(html).toContain('gr_internal');
    expect(html).toContain('over MCP');
    expect(html).toContain('Errors on our server');
  });

  it('says that a call of an agent is stored with the account and its user agent', () => {
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain('the user agent string of your browser or AI agent');
    expect(text).toContain(
      'Your account ID, if you are signed in or use an API key or a connected AI agent',
    );
  });

  it('says that the text of a new error reaches us by email', () => {
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain('the text of a new error is sent to us by email through Resend');
    expect(thirdParties.replace(/\s+/g, ' ')).toContain('the text of new technical errors');
    expect(text).not.toContain('are not shared with anyone. We record');
  });

  // The events of shared/analyticsEvents.ts, and what recordSignup adds.
  it('names what the product analytics record', () => {
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain('the parts of a report you open');
    expect(text).toContain('upgrade prompts you see');
    expect(text).toContain('the first page of that visit and the name of the site you came from');
    expect(text).toContain('We sometimes look at the events of one account');
    expect(text).toContain('From this shortened address we find the country on our own server');
  });

  it('says that a short history stays without the account ID', () => {
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain('a short history of each account');
    expect(text).toContain('we remove your account ID from this history');
    // Each kind of field that the table account_history keeps.
    for (const kept of [
      'how you signed up',
      'whether it was a trial',
      'whether you paid',
      'who deleted the account',
      'the days on the plan',
    ])
      expect(text).toContain(kept);
    expect(text).toContain('and the history of accounts (section 7)');
    expect(text).toContain('delete the account and all its data, except the history below');
  });

  // Every outside service the server sends personal data to. When code starts
  // calling a new one, add it here and to section 5 in the same change.
  it.each([
    ['Hetzner', 'hosting'],
    ['Neon', 'DATABASE_URL'],
    ['Google OAuth', 'passport-google-oauth20'],
    ['Cloudflare', 'Turnstile, and the Umami script on analytics.hdrobots.com'],
    ['Resend', 'RESEND_API_KEY'],
    ['OpenAI', 'OPENAI_API_KEY'],
    ['Anthropic', 'ANTHROPIC_API_KEY'],
    ['Google', 'GEMINI_API_KEY'],
    ['Groq', 'GROQ_API_KEY'],
    ['OpenRouter', 'embeddingService.ts, page text for embeddings; aiTracking/llm.ts, prompts'],
    ['cloro', 'CLORO_API_KEY, aiTracking/vendors/cloro.ts, tracked prompts'],
    ['Site-shot', 'analysisWorker.ts captureScreenshot, scanned URLs'],
    ['Polar', 'POLAR_ACCESS_TOKEN'],
  ])('lists %s in section 5 (%s)', (name) => {
    expect(thirdParties).toContain(name);
  });

  it('does not say the analytics share nothing, since Cloudflare delivers the script', () => {
    expect(html).not.toContain('no data is shared with third parties');
  });
});

describe('Privacy policy: WordPress plugin', () => {
  it('describes what the plugin sends, rendered on the server', () => {
    const section = html.slice(
      html.indexOf('2.7 WordPress plugin'),
      html.indexOf('3. How we use your data'),
    );
    expect(html).toContain('2.7 WordPress plugin');
    expect(section).not.toContain('only when a site administrator uses it');
    expect(section).toContain('sends data to GenReady when a site administrator uses it');
    expect(section).toContain(
      'To check a page without an account, it sends the site address, the page address',
    );
    expect(section).toContain('The plugin can show the result for 30 days.');
    expect(section).toContain(
      'If nobody sets the password within 30 days, we delete the account and its data.',
    );
    expect(section).toContain('the titles, addresses and types of published pages and posts');
    // LlmsTxtFix::site_input(), JsonLdFix::preview() and wp_facts() of the plugin.
    expect(section).toContain('the site title and tagline');
    expect(section).toContain('the ID of the GenReady report');
    expect(section).toContain('If the home page shows the latest posts, it sends the site title');
    expect(section).toContain('sets no cookies');
  });

  // Lists::refresh() of the plugin, isPublicFile() and the access log of the web server.
  it('describes the download of the "AI bots" check: when, what we get, what we keep', () => {
    const text = html
      .slice(html.indexOf('2.7 WordPress plugin'), html.indexOf('2.8 Marketing email'))
      .replace(/<[^>]+>/g, '')
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ');
    for (const part of [
      'It is off until an administrator turns it on.',
      'does not store the address',
      'soon after "Turn on", after an activation or an update of the plugin, and then once a week',
      'we receive the IP address of the web server of the site and the plugin version',
      'We do not receive the site address, the counts or any data about site visitors.',
      'We leave these downloads out of our product analytics (section 2.5).',
      'Our web server writes them to its normal access log',
      'We delete each entry after 30 days at the latest.',
      'the browser of the administrator loads the image from GenReady, so we receive the IP address of the administrator',
    ]) {
      expect(text).toContain(part);
    }
  });

  it('promises the 30-day deletion in Data retention', () => {
    const retention = html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights'));
    expect(retention).toContain(
      'If nobody sets the password of an account that the WordPress plugin created within 30 days, we delete the account and all its data, except the history below.',
    );
  });

  // Caddy: a new log file each day, deletion of files after 23 days (roll_keep_for 552h).
  it('gives the limit of the access log in Data retention', () => {
    const retention = html
      .slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights'))
      .replace(/\s+/g, ' ');
    expect(retention).toContain('The access log of our web server');
    expect(retention).toContain('We delete each entry after 30 days at the latest.');
  });
});

describe('Privacy policy: marketing email', () => {
  const section = html.slice(
    html.indexOf('id="marketing-email"'),
    html.indexOf('3. How we use your data'),
  );

  it('has an anchored section with the consent record, basis and withdrawal', () => {
    expect(html).toContain('id="marketing-email"');
    expect(section).toContain('Art. 6(1)(a)');
    expect(section).toContain('account page');
    expect(section).toMatch(/we remove\s+the\s+record/);
    expect(section).not.toMatch(/delete\s+the\s+record/);
    expect(section).toContain('We send no marketing email without your consent.');
  });

  it('points to the section from the legal basis list', () => {
    const basis = html.slice(html.indexOf('4. Legal basis'), html.indexOf('5. Third-party'));
    expect(basis).toContain('href="#marketing-email"');
  });

  it('shows the new date', () => {
    expect(html).toContain('Last updated: January 1, 2027');
  });
});

describe('Privacy policy: Google Search Console data', () => {
  const section = html.slice(
    html.indexOf('id="google-search-console"'),
    html.indexOf('3. How we use your data'),
  );

  it('has an anchored section', () => {
    expect(html).toContain('id="google-search-console"');
    expect(section).toContain('Google Search Console data');
  });

  it('says what is read, what is stored, how long and how to delete', () => {
    expect(section).toContain('clicks and impressions');
    expect(section).toContain('paid plan');
    expect(section).toContain('90 days');
    expect(section).toContain('Disconnect');
    expect(section).toContain('Sites page');
    expect(section).toContain('encrypted');
  });

  it('carries the Limited Use sentence word for word', () => {
    const text = section
      .replace(/<[^>]+>/g, '')
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, ' ');
    expect(text).toContain(
      "GenReady's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
  });

  it('links the Google API Services User Data Policy', () => {
    expect(section).toMatch(
      /<a [^>]*href="https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy"[^>]*>Google API Services User Data Policy<\/a>/,
    );
  });

  it('says what the first sync on a paid plan loads', () => {
    const text = section.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(text).toContain('up to 16 months of past days');
  });

  it('lists the Search Console API in section 5', () => {
    expect(thirdParties).toContain('Google (Search Console API)');
  });

  it('promises the deletion in Data retention', () => {
    const retention = html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights'));
    expect(retention).toContain('Search Console');
    expect(retention).toContain('90 days');
  });
});

describe('Privacy policy: Cloudflare data', () => {
  const asText = (part: string) =>
    part
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ');
  const start = html.indexOf('id="cloudflare"');
  const section = asText(html.slice(start, html.indexOf('id="ai-visibility"')));
  const retention = asText(
    html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights')),
  );

  it('has an anchored section after Search Console', () => {
    expect(start).toBeGreaterThan(html.indexOf('id="google-search-console"'));
    expect(section).toContain('2.10 Cloudflare data');
  });

  // The fields of ROWS_QUERY, readIdentity and listZones in aiBots/cloudflareClient.ts.
  it('names each kind of data that GenReady reads', () => {
    for (const part of [
      'ID of your Cloudflare login',
      'names and plans of their zones',
      'the page path, the user agent, the IP address, the status code and the content type',
      'how Cloudflare labels the bot',
    ]) {
      expect(section).toContain(part);
    }
  });

  it('says that the IP address is checked in memory, not stored, and can be of a person', () => {
    expect(section).toContain('We do this in server memory. We do not store the IP address');
    expect(section).toContain('the IP address of a person can be in this check');
  });

  it('gives legitimate interest as the basis of the IP check, here and in section 4', () => {
    expect(section).toContain(
      'The legal basis for this check is our legitimate interest (Art. 6(1)(f)): the owner of a site needs to know which visits come from real bots.',
    );
    expect(section).toContain('We check the address only in memory and never store it.');
    const basis = html.slice(html.indexOf('4. Legal basis'), html.indexOf('5. Third-party'));
    const item = basis.split('<li>').find((part) => part.includes('Legitimate interest')) ?? '';
    expect(item).toContain('href="#cloudflare"');
    expect(asText(item).replace(/ (?=[),])/g, '')).toContain(
      'checking that a visit comes from the real bot (section 2.10)',
    );
  });

  // The numbers that cleanupAiBots.ts deletes by.
  it('promises the retention of the code, in the section and in Data retention', () => {
    for (const text of [section, retention]) {
      expect(text).toContain(`the counts for each page for ${PAGE_ROWS_KEPT_DAYS} days`);
      expect(text).toContain(`the totals for each bot for ${TOTALS_KEPT_MONTHS} months`);
      expect(text).toMatch(new RegExp(`counts ${LOST_PLAN_DAYS} days later`));
    }
  });

  // Deleting a site archives it (archiveDomain), so its rows stay.
  it('does not promise that the counts go with a deleted site', () => {
    expect(section).toContain('If you delete a site from GenReady, we stop reading its visits.');
    expect(section).toContain(
      'Its stored counts stay for the times above, or until you disconnect.',
    );
  });

  // releaseLinks deletes the counts only: ai_bot_sites and the marks stay.
  it('says what a disconnect does not delete, and that a mark names who set it', () => {
    expect(section).toContain('who set each mark and when');
    expect(section).toContain(
      'The result of the robots.txt check stays until you delete your account, also after you disconnect.',
    );
    expect(retention).toContain(
      'The result of the robots.txt check stays until you delete your account.',
    );
  });

  it('says how to delete the data, and lists the API in section 5', () => {
    expect(section).toContain('Click Disconnect next to the Cloudflare account');
    expect(section).toContain(
      'We also ask Cloudflare to end the approval. You can check this in your Cloudflare account.',
    );
    expect(thirdParties).toContain('Cloudflare (API)');
  });
});

describe('Privacy policy: AI visibility tracking', () => {
  const asText = (part: string) =>
    part
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ');
  const section = asText(
    html.slice(html.indexOf('id="ai-visibility"'), html.indexOf('3. How we use your data')),
  );
  const searchConsole = asText(
    html.slice(html.indexOf('id="google-search-console"'), html.indexOf('id="cloudflare"')),
  );
  const rowOf = (name: string) =>
    asText(
      thirdParties.split('<tr>').find((row) => row.includes(`<strong>${name}</strong>`)) ?? '',
    );

  it('has an anchored section', () => {
    expect(html).toContain('id="ai-visibility"');
    expect(section).toContain('AI visibility tracking');
  });

  // The fields of buildPayload and buildBatchItem in vendors/cloro.ts.
  it('names each kind of data that cloro gets', () => {
    for (const text of [section, rowOf('Cloro Incorporation Ltd.')]) {
      for (const part of [
        'prompt',
        'Google search',
        'country',
        'language',
        'task number',
        'priority',
      ]) {
        expect(text).toContain(part);
      }
    }
  });

  it('does not claim that cloro gets nothing else about the account', () => {
    expect(section).toContain('We do not send your name or your email address.');
    expect(asText(html)).not.toMatch(/(anything else|nothing) about you or your account/i);
    expect(rowOf('Cloro Incorporation Ltd.')).toContain('(cloro.com), Malta');
  });

  // inputFor in aiTracking/draft.ts: hostname, display name, page addresses and text, queries.
  it('names the page addresses that go to the AI model', () => {
    expect(section).toContain('the addresses and the beginning of the text of up to 10 pages');
    expect(section).toContain('the part after a "?" or "#"');
    expect(rowOf('OpenRouter')).toContain('page addresses');
  });

  // Listen (phase 3d): ai_listen_posts text goes after 90 days, rows after 26 weeks.
  it('names Bright Data and the 90 days for the text of Reddit and X posts', () => {
    expect(section).toContain('Reddit and X posts.');
    expect(section).toContain('through a company called Bright Data');
    expect(section).toContain('for 90 days, without author names');
    expect(section).toContain('the same AI model as the prompt setup');
    expect(section).toContain('parts of the AI answers that cite the thread');
    expect(asText(html)).toContain('the top comments of Reddit and X posts for 90 days');
    expect(rowOf('Bright Data Ltd.')).toContain('public links');
    expect(asText(thirdParties)).toContain('Bright Data Ltd. (brightdata.com), Israel');
  });

  it('says that Bright Data searches Reddit first, Google when that finds nothing, and Google for X', () => {
    expect(section).toContain('Bright Data searches Reddit for the topic words of your site.');
    expect(section).toContain(
      'When that finds no posts, it searches Google for Reddit threads about those words.',
    );
    expect(section).toContain('It finds X posts with a Google search.');
    expect(section).not.toContain('Bright Data searches Google for the topic words');
    expect(rowOf('Bright Data Ltd.')).toContain('found with a Reddit search or a Google search');
  });

  // ai_source_urls has no owner, so its rows outlive an account.
  // ai_source_urls and ai_gap_places have no owner, so their rows outlive an account.
  it('says what stays after an account is deleted: two shared lists', () => {
    expect(section).toContain('two shared lists of public data');
    expect(section).not.toContain('one shared list');
    expect(section).toContain('web addresses and titles that AI answers cited');
    expect(section).toContain('pages and platform sites that GenReady checked for the gap list');
    expect(section).toContain('article, platform or not a gap');
    const retention = asText(html.slice(html.indexOf('7. Data retention')));
    expect(retention).toContain('Two shared lists of public web data stay');
    expect(retention).toContain('web addresses and titles that AI answers cited');
    expect(retention).toContain('pages that GenReady checked for the gap list');
  });

  // ai_briefs and ai_brief_checks cascade from domains (migrations/0032_ai_gaps.sql).
  it('says that briefs and their weekly checks are deleted with the site', () => {
    const kept = section.slice(section.indexOf('How long we keep it'));
    expect(kept).toContain('We delete a brief and its weekly checks with the site.');
  });

  it('says that the brief writer gets page addresses without "?" or "#" parts', () => {
    const briefs = section.slice(section.indexOf('Briefs.'), section.indexOf('What we store'));
    expect(briefs).toContain('without the part after a "?" or "#"');
  });

  it('names all that stays after 90 days', () => {
    const kept = section.slice(section.indexOf('How long we keep it'));
    for (const part of ['settings', 'prompts', 'results', 'titles', 'brand names that ChatGPT']) {
      expect(kept).toContain(part);
    }
  });

  it('lists the tracking data at Neon', () => {
    expect(rowOf('Neon')).toContain('AI visibility data (prompts, answers and results)');
  });

  it('says that the country from Search Console can be saved, shared and kept', () => {
    expect(searchConsole).toMatch(/saved prompts and the country go to cloro/);
    expect(searchConsole).toMatch(/country .* the time .* stay after you disconnect/);
    expect(searchConsole).not.toContain('We share it with no one');
  });

  // PROVIDER in aiTracking/llm.ts.
  it('limits the promise about the model hosts to the prompt suggestions', () => {
    const row = rowOf('OpenRouter');
    expect(row).toContain('embeddings');
    expect(row).toMatch(/For prompt suggestions .* do not keep the data and do not train on it/);
  });

  it('says that the Search Console queries need the box and are not stored', () => {
    expect(searchConsole).toContain('Use my Search Console queries to suggest prompts');
    expect(searchConsole).toContain('top 100 search queries');
    expect(searchConsole).toContain('We do not store the list');
    // False since the queries can go to OpenRouter.
    expect(searchConsole).not.toContain('or share it with other parties');
  });

  it('says that accepted prompts outlive a disconnect and a delete', () => {
    expect(searchConsole).toMatch(/prompts, .* you saved .* stay/);
    // A deleted prompt is only retired: its row and its results stay.
    expect(section).toMatch(/delete a prompt, we stop asking it/);
  });

  it('says that another account can see a free snapshot of the same site', () => {
    expect(section).toContain('another account adds the same site within 30 days');
  });

  // setupInputs.ts makes the prompts without Search Console. ensureProfile in snapshotProcess.ts
  // keeps the brand names of an earlier setup, and the answers are counted with them.
  it('says what a snapshot uses of an earlier setup', () => {
    expect(section).toContain('The prompts of a snapshot never use Search Console data.');
    expect(section).toContain('If you saved brand names for the site on an earlier paid plan');
    expect(section).not.toContain('Snapshots never use Search Console data');
  });

  it('promises the deletion of the answer texts in Data retention', () => {
    const retention = asText(
      html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights')),
    );
    expect(retention).toContain(`AI answers for ${ANSWER_TEXT_RETENTION_DAYS} days`);
  });
});

describe('Privacy policy: client users', () => {
  const section = html.slice(
    html.indexOf('2.12 Client users'),
    html.indexOf('3. How we use your data'),
  );

  it('says what we store at invite time, at join time, and what a client user sees', () => {
    expect(section).toContain('An agency can invite its clients to a read-only portal.');
    expect(section).toContain(
      'When an agency invites a client user, we store their email address. When they join, we also store their name and the agency that invited them.',
    );
    expect(section).toContain(
      'A client user sees the reports of the sites that the agency shares with that client.',
    );
  });
});
