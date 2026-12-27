import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { Footer } from './footer';
import { ScoreRingCluster } from './score-ring-cluster';

const render = (page: JSX.Element) => renderToString(<Router ssrPath="/">{page}</Router>);

describe('links to the page "How the score works"', () => {
  it('stands under the score of a report', () => {
    const html = render(<ScoreRingCluster overall={72} items={[]} />);
    expect(html).toContain('href="/how-the-score-works"');
  });

  it('stands in the footer', () => {
    expect(render(<Footer />)).toContain('href="/how-the-score-works"');
  });
});
