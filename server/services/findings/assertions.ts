/**
 * Evaluates a finding's assertions against fetched bytes.
 *
 * This is the cheap half of the fix loop: no browser, no model, no credit.
 * What it checks is exactly what a non-JS AI crawler sees, which is the same
 * raw HTML the analyzer scores, so "the assertion passes" and "the crawler is
 * happy" are the same statement.
 *
 * Pure: fetching happens in verifyService, so every case here is testable from
 * a string. An assertion whose resource is missing always fails. Verification
 * must never pass because we could not look.
 */
import * as cheerio from 'cheerio';
import { loadHtml } from '../../utils/htmlDepth';
import type { Assertion } from '@shared/findings/contract';
import {
  RobotsLimitError,
  parseRobots,
  pathCheck,
  type RobotsRules,
} from '../siteChecks/robotsEval';
import { evaluateConformance, parseLlmsTxt } from '../siteChecks/llmsTxtParser';

export interface PageResource {
  status: number;
  /** Where the request ended up, so redirects to https are visible. */
  finalUrl: string;
  html: string;
}

export interface TextResource {
  status: number;
  text: string;
  /** A firewall or bot protection answered in place of the site. */
  botProtection?: boolean;
}

export interface VerifyResources {
  pages: Record<string, PageResource>;
  robotsTxt?: TextResource | null;
  llmsTxt?: TextResource | null;
  sitemaps?: Record<string, TextResource>;
}

export interface AssertionOutcome {
  check: Assertion['check'];
  passed: boolean;
  /** One line a person or an agent can act on. Never includes page markup. */
  detail: string;
}

export interface ResourceRequests {
  pageUrls: string[];
  robotsTxt: boolean;
  llmsTxtUrl: string | null;
  sitemapUrls: string[];
}

/** What has to be fetched to evaluate this set of assertions, each thing once. */
export function resourceRequests(assertions: Assertion[]): ResourceRequests {
  const pageUrls = new Set<string>();
  const sitemapUrls = new Set<string>();
  let robotsTxt = false;
  let llmsTxtUrl: string | null = null;

  for (const assertion of assertions) {
    switch (assertion.check) {
      case 'robots_allows':
        robotsTxt = true;
        break;
      case 'llms_txt_present':
      case 'llms_txt_conformance':
        llmsTxtUrl = assertion.url;
        break;
      case 'sitemap_valid':
        sitemapUrls.add(assertion.url);
        break;
      default:
        pageUrls.add(assertion.url);
    }
  }

  return {
    pageUrls: Array.from(pageUrls),
    robotsTxt,
    llmsTxtUrl,
    sitemapUrls: Array.from(sitemapUrls),
  };
}

const CONFORMANCE_RANK: Record<string, number> = { malformed: 0, conformant: 1, exemplary: 2 };

function outcome(check: Assertion['check'], passed: boolean, detail: string): AssertionOutcome {
  return { check, passed, detail };
}

function unavailable(check: Assertion['check'], what: string): AssertionOutcome {
  return outcome(check, false, `Could not fetch ${what}, so this check is unproven.`);
}

interface RobotsCheck {
  rules: RobotsRules;
  /** The page of the last check. The bots of a page share its work and its budget. */
  path: string | null;
  mayRead: (bot: string) => boolean;
}

/** A file is parsed once for all checks against it. */
const robotsChecks = new WeakMap<object, RobotsCheck>();

function robotsCheckFor(robots: { text: string }): RobotsCheck {
  const known = robotsChecks.get(robots);
  if (known) return known;
  const check = { rules: parseRobots(robots.text), path: null, mayRead: () => true };
  robotsChecks.set(robots, check);
  return check;
}

/** Null when the rules take too long to check. */
function robotsAllows(robots: { text: string }, bot: string, path: string): boolean | null {
  let check = robotsCheckFor(robots);
  if (check.path !== path) {
    check = { rules: check.rules, path, mayRead: pathCheck(check.rules, path) };
    robotsChecks.set(robots, check);
  }
  try {
    return check.mayRead(bot);
  } catch (error) {
    if (error instanceof RobotsLimitError) return null;
    throw error;
  }
}

function metaRobotsTokens($: cheerio.CheerioAPI): string[] {
  const tokens: string[] = [];
  $('meta[name]').each((_, el) => {
    const name = ($(el).attr('name') ?? '').toLowerCase();
    if (name !== 'robots' && name !== 'googlebot' && name !== 'ai') return;
    const content = ($(el).attr('content') ?? '').toLowerCase();
    for (const token of content.split(',')) tokens.push(token.trim());
  });
  return tokens;
}

function jsonLdNodes($: cheerio.CheerioAPI): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    if (!raw?.trim()) return;
    try {
      const parsed = JSON.parse(raw);
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        const record = node as Record<string, unknown>;
        if (Array.isArray(record['@graph'])) queue.push(...(record['@graph'] as unknown[]));
        if (record['@type']) nodes.push(record);
      }
    } catch {
      // A script tag that does not parse is not structured data.
    }
  });
  return nodes;
}

function hasType(node: Record<string, unknown>, type: string): boolean {
  const declared = node['@type'];
  const wanted = type.toLowerCase();
  if (typeof declared === 'string') return declared.toLowerCase() === wanted;
  if (Array.isArray(declared)) {
    return declared.some((t) => typeof t === 'string' && t.toLowerCase() === wanted);
  }
  return false;
}

export function evaluateAssertion(
  assertion: Assertion,
  resources: VerifyResources,
): AssertionOutcome {
  if (assertion.check === 'robots_allows') {
    const robots = resources.robotsTxt;
    if (robots === null || robots === undefined) return unavailable(assertion.check, 'robots.txt');
    // The same rule as fetchRobotsTxt, which the scan uses: a server error, a
    // rate limit or bot protection is no answer, and any other 4xx is "no file".
    if (robots.botProtection) {
      return unavailable(assertion.check, 'robots.txt: bot protection answered instead');
    }
    if (robots.status >= 500 || robots.status === 429) {
      return unavailable(assertion.check, 'robots.txt');
    }
    if (robots.status >= 400) {
      return outcome(assertion.check, true, 'No robots.txt, so nothing is blocked.');
    }

    const allowed = robotsAllows(robots, assertion.bot, assertion.path);
    if (allowed === null) {
      return outcome(
        assertion.check,
        false,
        'Could not check robots.txt: its rules take too long to check, so this check is unproven.',
      );
    }
    return outcome(
      assertion.check,
      allowed,
      allowed
        ? `robots.txt allows ${assertion.bot} on ${assertion.path}.`
        : `robots.txt still blocks ${assertion.bot} on ${assertion.path}.`,
    );
  }

  if (assertion.check === 'llms_txt_present' || assertion.check === 'llms_txt_conformance') {
    const file = resources.llmsTxt;
    if (file === null || file === undefined) return unavailable(assertion.check, 'llms.txt');
    if (file.status >= 400 || !file.text.trim()) {
      return outcome(assertion.check, false, `No llms.txt served at ${assertion.url}.`);
    }
    if (assertion.check === 'llms_txt_present') {
      return outcome(assertion.check, true, 'llms.txt is served.');
    }

    const conformance = evaluateConformance(parseLlmsTxt(file.text));
    const passed =
      (CONFORMANCE_RANK[conformance.level] ?? 0) >= (CONFORMANCE_RANK[assertion.minLevel] ?? 1);
    return outcome(
      assertion.check,
      passed,
      passed
        ? `llms.txt is ${conformance.level}.`
        : `llms.txt is ${conformance.level}, below ${assertion.minLevel}.`,
    );
  }

  if (assertion.check === 'sitemap_valid') {
    const sitemap = resources.sitemaps?.[assertion.url];
    if (!sitemap) return unavailable(assertion.check, assertion.url);
    if (sitemap.status >= 400) {
      return outcome(assertion.check, false, `No sitemap served at ${assertion.url}.`);
    }
    const head = sitemap.text.slice(0, 2000).toLowerCase();
    const valid = head.includes('<urlset') || head.includes('<sitemapindex');
    return outcome(
      assertion.check,
      valid,
      valid
        ? 'Sitemap is valid XML with a urlset or index root.'
        : 'That path does not serve sitemap XML.',
    );
  }

  const page = resources.pages[assertion.url];
  if (!page) return unavailable(assertion.check, assertion.url);

  if (assertion.check === 'http_ok') {
    const ok = page.status >= 200 && page.status < 300;
    return outcome(assertion.check, ok, `${assertion.url} answered ${page.status}.`);
  }

  if (assertion.check === 'https_enabled') {
    const secure = page.finalUrl.startsWith('https://');
    return outcome(
      assertion.check,
      secure,
      secure ? 'The page is served over https.' : 'The page is still served over plain http.',
    );
  }

  if (page.status >= 400) {
    return outcome(assertion.check, false, `${assertion.url} answered ${page.status}.`);
  }

  const $ = loadHtml(page.html);

  switch (assertion.check) {
    case 'h1_count': {
      const count = $('h1').length;
      return outcome(
        assertion.check,
        count === assertion.eq,
        `Found ${count} h1 heading${count === 1 ? '' : 's'}, expected ${assertion.eq}.`,
      );
    }
    case 'meta_robots_lacks': {
      const present = metaRobotsTokens($).includes(assertion.token);
      return outcome(
        assertion.check,
        !present,
        present
          ? `The page still declares ${assertion.token}.`
          : `No ${assertion.token} directive on the page.`,
      );
    }
    case 'jsonld_present': {
      const nodes = jsonLdNodes($);
      return outcome(
        assertion.check,
        nodes.length > 0,
        nodes.length > 0
          ? `Found ${nodes.length} JSON-LD node${nodes.length === 1 ? '' : 's'}.`
          : 'No parseable JSON-LD on the page.',
      );
    }
    case 'jsonld_has_type': {
      const match = jsonLdNodes($).find((node) => hasType(node, assertion.type));
      if (!match) {
        return outcome(assertion.check, false, `No JSON-LD node declares ${assertion.type}.`);
      }
      const missing = (assertion.requiredProps ?? []).filter((prop) => {
        const value = match[prop];
        return value === undefined || value === null || value === '';
      });
      return outcome(
        assertion.check,
        missing.length === 0,
        missing.length === 0
          ? `${assertion.type} is declared with the required properties.`
          : `${assertion.type} is declared but missing: ${missing.join(', ')}.`,
      );
    }
    case 'alt_text_coverage': {
      const images = $('img');
      if (images.length === 0) {
        return outcome(assertion.check, true, 'The page has no images.');
      }
      let described = 0;
      images.each((_, el) => {
        if (($(el).attr('alt') ?? '').trim().length > 0) described += 1;
      });
      const percent = Math.round((described / images.length) * 100);
      return outcome(
        assertion.check,
        percent >= assertion.minPercent,
        `${described} of ${images.length} images have alt text (${percent}%), needed ${assertion.minPercent}%.`,
      );
    }
    default: {
      // Exhaustive: a new assertion type must be handled before it ships.
      const unreachable: never = assertion;
      return outcome((unreachable as Assertion).check, false, 'This check is not implemented yet.');
    }
  }
}
