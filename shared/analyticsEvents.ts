/**
 * Every event in app_events, with the fields a browser may send for it. The
 * server stores nothing else (server/routes/analytics.ts).
 *
 * A new event needs a question that it answers. A fact that a table has
 * already gets no event. There is no kind for free text or for a scanned
 * address, on purpose: rows stay for 12 months.
 */

/** An array is the list of the allowed values. */
export type FieldKind = 'uuid' | 'bool' | 'path' | 'address' | 'name' | 'list' | readonly string[];

/** What an upgrade prompt offers. */
import { GAP_KINDS } from './aiGaps';

export const UPGRADE_FEATURES = [
  'ai_visibility',
  'search_console',
  'ai_bots',
  'scan_limit',
  'site_limit',
  'report_fixes',
  'pdf',
] as const;
export type UpgradeFeature = (typeof UPGRADE_FEATURES)[number];

export const BROWSER_EVENTS = {
  page_view: { path: 'path', referrer: 'address' },
  // How many people come? A scraper with the name of a normal browser only opens the page.
  visitor_active: {},
  report_viewed: { reportId: 'uuid' },
  report_tab_viewed: { tab: 'name' },
  signup_gate_shown: { reason: ['anon_daily_cap', 'header_signup'] },
  upgrade_prompt_shown: { feature: UPGRADE_FEATURES },
  fix_taken: { kind: ['list_copied', 'file_copied', 'file_downloaded'] },
  share_link_copied: { kind: ['page', 'site'] },
  pdf_downloaded: { kind: ['page', 'site'] },
  urgency_panel_shown: { reportId: 'uuid', triggers: 'list' },
  urgency_panel_clicked: { reportId: 'uuid' },
  ai_snapshot_offer_shown: { reportId: 'uuid', state: 'name' },
  ai_bots_refused_shown: { domainId: 'uuid', bot: 'name' },
  ai_bots_block_marked_intentional: { domainId: 'uuid', bot: 'name' },
  // Which hand-off of a plan do people use, and for which kind of plan?
  plan_handoff: {
    domainId: 'uuid',
    kind: GAP_KINDS,
    action: ['copy_prompt', 'download', 'email'],
  },
  // These three have their own check, checkHelpEventData in shared/helpEvents.ts.
  help_search: null,
  help_search_click: null,
  help_feedback: null,
} as const satisfies Record<string, Record<string, FieldKind> | null>;
export type BrowserEvent = keyof typeof BROWSER_EVENTS;

/** Only the server records these. A browser that sends one gets a 400. */
export const SERVER_EVENTS = [
  'api_request',
  'client_error',
  'server_error',
  'signup',
  'agent_connected',
  'scan_started',
  'checkout_started',
  'plan_started',
  // Does the agent of an account see our tools at all? Only the first time.
  'mcp_tools_listed',
  'mcp_tool_call',
  'search_console_connected',
  'search_console_property_matched',
  'cloudflare_connected',
  'cloudflare_zone_matched',
  'ai_tracking_setup_started',
  'ai_tracking_activated',
  'ai_tracking_prompts_edited',
  'ai_snapshot_seen',
  'ai_snapshot_started',
  'weekly_summary_sent',
] as const;
export type ServerEvent = (typeof SERVER_EVENTS)[number];
export type EventName = BrowserEvent | ServerEvent;

/** A view shows a percentage only from this number of accounts on. Below it, one account moves it too much. */
export const MIN_FOR_PERCENT = 20;

const FORMS: Record<Extract<FieldKind, string>, (value: unknown) => boolean> = {
  uuid: matches(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i),
  bool: (value) => typeof value === 'boolean',
  path: matches(/^\/[^?#]{0,199}$/),
  address: (value) => typeof value === 'string' && value.length <= 500,
  name: matches(/^[\w .:-]{1,40}$/),
  list: matches(/^[\w.:,-]{1,200}$/),
};

function matches(form: RegExp): (value: unknown) => boolean {
  return (value) => typeof value === 'string' && form.test(value);
}

const isAllowed = (kind: FieldKind, value: unknown): boolean =>
  typeof kind === 'string' ? FORMS[kind](value) : kind.includes(value as string);

export function isBrowserEvent(name: string): name is BrowserEvent {
  return Object.prototype.hasOwnProperty.call(BROWSER_EVENTS, name);
}

/** Only the named fields, and only values of the right kind. A wrong value drops the field, not the event. */
export function pickEventData(event: BrowserEvent, data: unknown): Record<string, unknown> {
  const fields: Record<string, FieldKind> | null = BROWSER_EVENTS[event];
  if (!fields || typeof data !== 'object' || data === null) return {};
  const sent = data as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([field, kind]) => isAllowed(kind, sent[field]))
      .map(([field]) => [field, sent[field]]),
  );
}
