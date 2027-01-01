import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlansCard, type PlansView } from './plans-card';

const PLANS: PlansView = {
  now: { customers: 4, trials: 1, cancelScheduled: 2 },
  period: { started: 3, trialsEndedUnpaid: 6, customersEnded: 7, deleted: 8 },
  customersAtMonthStart: 25,
  customersEndedThisMonth: 5,
  reasons: [{ reason: 'too_expensive', count: 2 }],
  rows: [
    {
      at: '2027-01-12T10:00:00.000Z',
      kind: 'plan_changed',
      fromPlan: 'pro1',
      toPlan: 'free',
      detail: null,
      userId: null,
    },
  ],
};

function render(data: PlansView): string {
  const client = new QueryClient();
  client.setQueryData(['/api/admin/analytics/plans?range=7d'], data);
  return renderToString(
    <QueryClientProvider client={client}>
      <PlansCard period="range=7d" />
    </QueryClientProvider>,
  )
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, '|')
    .replace(/\|+/g, '|');
}

describe('PlansCard', () => {
  const text = render(PLANS);

  it('shows the plans now and what happened in the period', () => {
    for (const pair of [
      'Customers|4',
      'Trials|1',
      'Cancellation scheduled|2',
      'Plans started|3',
      'Trials ended without payment|6',
      'Customers lost|7',
      'Accounts deleted|8',
    ])
      expect(text).toContain(`|${pair}|`);
  });

  it('shows the churn of this month, with a percentage only from 20 customers on', () => {
    expect(text).toContain('Lost this month|5 of 25 (20%)|');
    expect(text).toContain(
      'A customer who started and left in the same month is only in the first of the two numbers.',
    );
    expect(render({ ...PLANS, customersAtMonthStart: 6 })).toContain('Lost this month|5 of 6|');
  });

  it('shows the reasons, or that there is none', () => {
    expect(text).toContain('Too expensive|2|');
    expect(render({ ...PLANS, reasons: [] })).toContain(
      'No cancellation with a reason in this period.',
    );
  });

  it('lists the changes', () => {
    expect(text).toContain('|2027-01-12|Plan changed: pro1 to free|');
  });
});
