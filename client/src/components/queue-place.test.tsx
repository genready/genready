import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LazyMotion, domAnimation } from 'framer-motion';
import { Router } from 'wouter';
import { QueuePlace, formatWait } from './queue-place';
import { ProgressTracker } from './progress-tracker';

const render = (el: React.ReactElement) =>
  renderToString(
    <Router ssrPath="/report/abc">
      <LazyMotion features={domAnimation} strict>
        {el}
      </LazyMotion>
    </Router>,
  )
    .replace(/<!-- -->/g, '')
    .replace(/&#x27;/g, "'");

describe('formatWait', () => {
  it('uses seconds under a minute and minutes after', () => {
    expect(formatWait(1)).toBe('about 1 second');
    expect(formatWait(6)).toBe('about 6 seconds');
    expect(formatWait(59)).toBe('about 59 seconds');
    expect(formatWait(60)).toBe('about 1 minute');
    expect(formatWait(150)).toBe('about 3 minutes');
  });
});

describe('QueuePlace', () => {
  it('tells the first scan in line that it is next', () => {
    const html = render(<QueuePlace position={1} estimatedStartSeconds={6} signedIn={false} />);
    expect(html).toContain("You're next in the queue");
    expect(html).toContain('Your scan starts in about 6 seconds.');
    expect(html).not.toContain('ahead of yours.');
    expect(html).not.toContain('data-ahead');
  });

  it('shows the place in line and one mark for each scan ahead', () => {
    const html = render(<QueuePlace position={4} estimatedStartSeconds={25} signedIn={false} />);
    expect(html).toContain("You're in the queue");
    expect(html).toContain('3 scans are ahead of yours.');
    expect(html.match(/data-ahead/g)).toHaveLength(3);
    expect(html).toContain('data-you');
  });

  it('caps the marks for a long line and counts the rest', () => {
    const html = render(<QueuePlace position={20} estimatedStartSeconds={130} signedIn={false} />);
    expect(html.match(/data-ahead/g)).toHaveLength(5);
    expect(html).toContain('+14');
  });

  it('says 1 scan ahead in the singular', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html).toContain('1 scan is ahead of yours.');
  });

  // Users care about their place and the wait, not about server capacity.
  it('draws the busy lanes without naming a scanner count', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html.match(/data-lane/g)).toHaveLength(3);
    expect(html).not.toMatch(/scanner/i);
  });

  it('tells a signed-in user that the report waits in the list of scans', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn />);
    expect(html).toContain('You can leave this page');
    expect(html).toContain('href="/dashboard/scans"');
  });

  it('tells a visitor to keep the page open', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html).toContain('Keep this page open');
    expect(html).not.toContain('href="/dashboard/scans"');
  });
});

describe('QueuePlace priority', () => {
  it('names the priority queue for a paid plan', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn priority />);
    expect(html).toContain('Priority queue: your scans start sooner than free scans');
  });

  it('says nothing about priority for a free scan', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html).not.toContain('data-priority');
  });

  it('passes the priority flag from the status to the view', () => {
    const report = {
      status: 'queued',
      queue: { position: 1, estimatedStartSeconds: 6, priority: true },
    } as never;
    expect(render(<ProgressTracker report={report} signedIn />)).toContain('Priority queue');
  });
});

describe('ProgressTracker with a queue', () => {
  it('shows the queue view while the scan is queued', () => {
    const report = {
      status: 'queued',
      queue: { position: 2, estimatedStartSeconds: 13 },
    } as never;
    const html = render(<ProgressTracker report={report} />);
    expect(html).toContain("You're in the queue");
    expect(html).not.toContain('Analyzing Your Website');
    expect(html).not.toContain('% complete');
  });

  it('hides the queue view when the scan runs', () => {
    const report = {
      status: 'rendering',
      queue: { position: 2, estimatedStartSeconds: 13 },
    } as never;
    const html = render(<ProgressTracker report={report} />);
    expect(html).not.toContain('in the queue');
    expect(html).toContain('Analyzing Your Website');
  });

  it('hides the queue view when the status has no queue field', () => {
    const html = render(<ProgressTracker report={{ status: 'queued' } as never} />);
    expect(html).not.toContain('in the queue');
  });
});
