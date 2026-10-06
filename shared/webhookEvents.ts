/**
 * The events a webhook can subscribe to.
 *
 * One list for the server (validation in both the session and the v1 routes)
 * and the webhook dialog, so an event cannot exist on one side only. The v1
 * route once accepted two of the three, and the dialog offered none.
 */
export const WEBHOOK_EVENT_IDS = [
  'report.completed',
  'report.failed',
  'finding.regressed',
] as const;

export type WebhookEventId = (typeof WEBHOOK_EVENT_IDS)[number];

export interface WebhookEventInfo {
  id: WebhookEventId;
  label: string;
  description: string;
}

export const WEBHOOK_EVENTS: readonly WebhookEventInfo[] = [
  {
    id: 'report.completed',
    label: 'Report completed',
    description: 'A scan started with this key finished. Carries the scores.',
  },
  {
    id: 'report.failed',
    label: 'Report failed',
    description:
      'A scan started with this key could not finish, for example a blocked or missing page.',
  },
  {
    id: 'finding.regressed',
    label: 'Finding regressed',
    description: 'A problem that was confirmed fixed has come back on a later scan.',
  },
];

/** Ticked in the dialog. A failed scan is as much news as a finished one. */
export const DEFAULT_DIALOG_WEBHOOK_EVENTS: WebhookEventId[] = [
  'report.completed',
  'report.failed',
];
