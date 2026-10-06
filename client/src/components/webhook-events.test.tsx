import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { WebhookEventPicker } from './webhook-events';
import { WEBHOOK_EVENT_IDS, DEFAULT_DIALOG_WEBHOOK_EVENTS } from '@shared/webhookEvents';

describe('webhook events', () => {
  it('offers every event, each with its id', () => {
    const html = renderToString(<WebhookEventPicker selected={[]} onToggle={() => {}} />);
    for (const id of WEBHOOK_EVENT_IDS) expect(html).toContain(id);
  });

  it('starts with finished and failed scans ticked', () => {
    expect(DEFAULT_DIALOG_WEBHOOK_EVENTS).toEqual(['report.completed', 'report.failed']);
  });

  it('asks for at least one event', () => {
    const html = renderToString(<WebhookEventPicker selected={[]} onToggle={() => {}} />);
    expect(html).toContain('Tick at least one event.');
  });
});
