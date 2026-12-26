import { selfHost } from './selfHost';

/**
 * The scopes an API key can carry.
 *
 * One list, shared by the server (defaults and validation) and the key
 * creation UI, so a scope cannot exist in the guard without being offerable
 * to the person who needs it. Adding an entry here is what makes a scope
 * real; `default: true` is what makes every new key carry it.
 */
export interface ApiScope {
  id: string;
  label: string;
  description: string;
  /** For a self-hosted copy, when the description is about the limits of the cloud. */
  copyDescription?: string;
  /** Granted when the caller names no scopes. */
  default: boolean;
}

export const API_SCOPES: ApiScope[] = [
  {
    id: 'analyze',
    label: 'Run analyses',
    description: 'Submit URLs for analysis and cancel runs in progress.',
    default: true,
  },
  {
    id: 'report:read',
    label: 'Read reports',
    description: 'Read a single page report, including its fix checklist.',
    default: true,
  },
  {
    id: 'report:list',
    label: 'List reports',
    description: 'Page through the reports this account has produced.',
    default: true,
  },
  {
    id: 'usage:read',
    label: 'Read usage',
    description: 'Read credit balance and daily API usage.',
    copyDescription: 'Read how many reports and API calls the account made.',
    default: true,
  },
  {
    id: 'domain:read',
    label: 'Read site data',
    description:
      'List monitored domains and read their site-wide fix plans. Covers every page of a site, so it is off unless you ask for it.',
    default: false,
  },
  {
    id: 'domain:write',
    label: 'Add and verify sites',
    description:
      'Add a site to this account and check its verification tag. Used by the WordPress plugin.',
    default: false,
  },
  {
    id: 'site:analyze',
    label: 'Start site analyses',
    description:
      "Let an agent scan a whole site on its own. It uses the site's weekly analysis, not credits. Off unless you ask for it.",
    copyDescription:
      'Let an agent scan a whole site on its own, as often as it wants. Off unless you ask for it.',
    default: false,
  },
  {
    id: 'content:write',
    label: 'Make content plans',
    description:
      'Make plans from the AI visibility list of a site and mark them done or dismissed. Each plan uses one of the 4 plans of the site this month. Off unless you ask for it.',
    copyDescription:
      'Make plans from the AI visibility list of a site and mark them done or dismissed. Off unless you ask for it.',
    default: false,
  },
];

/** The description for the person who picks the scopes of a key. */
export function scopeDescription({ description, copyDescription }: ApiScope): string {
  return (selfHost() && copyDescription) || description;
}

export const API_SCOPE_IDS: string[] = API_SCOPES.map((s) => s.id);

export const DEFAULT_SCOPE_IDS: string[] = API_SCOPES.filter((s) => s.default).map((s) => s.id);

export function isApiScope(value: string): boolean {
  return API_SCOPE_IDS.includes(value);
}
