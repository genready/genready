import type { Request } from 'express';

/**
 * Who made an event. A row of app_events is never dropped because of its
 * label, so a wrong rule here can be corrected later.
 *
 * - internal: our own team, tests and tools
 * - agent: an assistant that acts for a person
 * - bot: a crawler, a script or an automated browser
 * - person: everyone else
 */
export type Traffic = 'person' | 'agent' | 'bot' | 'internal';

/** Marks a browser of the team. Set only by /internal-browser. */
export const INTERNAL_COOKIE = 'gr_internal';

export interface TrafficSignals {
  /** navigator.webdriver was true in the browser. */
  automated?: boolean;
  internalBrowser?: boolean;
  viaMcp?: boolean;
}

const OWN_TOOL = /GenReadyPrerenderer|GenReadyBot/i;
const ASSISTANT =
  /genready-mcp\/|Claude-User|claude-code|ChatGPT-User|Perplexity-User|MistralAI-User/i;
// CUBOT is a phone brand.
const BOT =
  /(?<!cu)bot|crawl|spider|headless|externalhit|externalagent|webindexer|googleother|python|curl/i;
// Since version 110 a desktop Chrome sends `Chrome/159.0.0.0`. An automated one
// (Playwright, Puppeteer) still sends the full version. Real browsers that do so
// too (Quest, Qt, Electron) add their own name, so only the plain form counts.
const FULL_VERSION = /\(KHTML, like Gecko\) Chrome\/(\d+)\.0\.[1-9]\d*\.\d+ Safari\/537\.36$/;
const FIRST_REDUCED_VERSION = 110;

function isAutomatedChrome(userAgent: string): boolean {
  if (/Android/i.test(userAgent)) return false;
  const major = FULL_VERSION.exec(userAgent)?.[1];
  return major !== undefined && Number(major) >= FIRST_REDUCED_VERSION;
}

/** The first rule that matches wins. */
export function classifyTraffic(
  input: TrafficSignals & { userAgent?: string; internalAccount?: boolean },
): Traffic {
  const userAgent = input.userAgent ?? '';
  if (input.internalAccount || input.internalBrowser || OWN_TOOL.test(userAgent)) return 'internal';
  if (input.viaMcp || ASSISTANT.test(userAgent)) return 'agent';
  if (input.automated || BOT.test(userAgent) || isAutomatedChrome(userAgent)) return 'bot';
  return 'person';
}

/** What a request says about its sender, apart from the user agent and the account. */
export function requestSignals(req: Request): TrafficSignals {
  return {
    internalBrowser: req.cookies?.[INTERNAL_COOKIE] === '1',
    automated: req.body?.automated === true,
  };
}
