import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { PLANS } from '@shared/plans';
import WordPress from './wordpress';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const html = renderToString(
  <Router ssrPath="/wordpress">
    <WordPress />
  </Router>,
).replace(/<!-- -->/g, '');

describe('WordPress page', () => {
  it('states the site count of the Agency plan from the plan table', () => {
    expect(html).toContain(`The Agency plan includes ${PLANS.agency.monitoredDomains} sites`);
  });
});
