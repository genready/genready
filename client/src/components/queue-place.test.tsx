import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LazyMotion, domAnimation } from 'framer-motion';
import { Router } from 'wouter';
import { QueuePlace, formatWait, scannerCount } from './queue-place';
import { ProgressTracker } from './progress-tracker';

const render = (el: React.ReactElement) =>
  renderToString(
    <Router ssrPath="/report/abc">
      <LazyMotion features={domAnimation} strict>
        {el}
      </LazyMotion>
    </Router>,
  ).replace(/<!-- -->/g, '');

describe('formatWait', () => {
  it('uses seconds under a minute and minutes after', () => {
    expect(formatWait(6)).toBe('about 6 s');
    expect(formatWait(59)).toBe('about 59 s');
    expect(formatWait(60)).toBe('about 1 min');
    expect(formatWait(150)).toBe('about 3 min');
  });
});

describe('QueuePlace', () => {
  it('tells the first scan in line that it is next', () => {
    const html = render(<QueuePlace position={1} estimatedStartSeconds={6} signedIn={false} />);
    expect(html).toContain('Your scan is next');
    expect(html).toContain('It starts in about 6 s.');
    expect(html).not.toContain('data-ahead');
  });

  it('shows the place in line and one mark for each scan ahead', () => {
    const html = render(<QueuePlace position={4} estimatedStartSeconds={25} signedIn={false} />);
    expect(html).toContain('You are number 4 in line');
    expect(html.match(/data-ahead/g)).toHaveLength(3);
    expect(html).toContain('data-you');
  });

  it('caps the marks for a long line and counts the rest', () => {
    const html = render(<QueuePlace position={20} estimatedStartSeconds={130} signedIn={false} />);
    expect(html.match(/data-ahead/g)).toHaveLength(8);
    expect(html).toContain('+11');
  });

  it('shows the 3 busy scanners', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html.match(/data-lane/g)).toHaveLength(3);
    expect(html).toContain('All 3 scanners are busy');
  });

  it('tells a signed-in user that the report waits on the dashboard', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn />);
    expect(html).toContain('You can leave this page');
    expect(html).toContain('href="/dashboard"');
  });

  it('tells a visitor to keep the page open', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} />);
    expect(html).toContain('Keep this page open');
    expect(html).not.toContain('href="/dashboard"');
  });
});

describe('scanner lanes from the server', () => {
  const lanes = (scanners?: number) =>
    render(
      <QueuePlace position={2} estimatedStartSeconds={13} signedIn={false} scanners={scanners} />,
    );

  it('draws one lane for each scanner the server reports', () => {
    const html = lanes(5);
    expect(html.match(/data-lane/g)).toHaveLength(5);
    expect(html).toContain('All 5 scanners are busy');
  });

  it('uses the singular for one scanner', () => {
    const html = lanes(1);
    expect(html.match(/data-lane/g)).toHaveLength(1);
    expect(html).toContain('The scanner is busy.');
  });

  it('caps the drawn lanes but names the real count', () => {
    const html = lanes(12);
    expect(html.match(/data-lane/g)).toHaveLength(8);
    expect(html).toContain('All 12 scanners are busy');
  });

  it('falls back to 3 when the count is missing or bad', () => {
    expect(scannerCount(undefined)).toBe(3);
    expect(scannerCount(0)).toBe(3);
    expect(scannerCount(Number.NaN)).toBe(3);
    expect(scannerCount(4.7)).toBe(4);
  });

  it('passes the count from the status to the view', () => {
    const report = {
      status: 'queued',
      queue: { position: 1, estimatedStartSeconds: 6, scanners: 4 },
    } as never;
    expect(render(<ProgressTracker report={report} />).match(/data-lane/g)).toHaveLength(4);
  });
});

describe('QueuePlace priority', () => {
  it('names the priority queue for a paid plan', () => {
    const html = render(<QueuePlace position={2} estimatedStartSeconds={13} signedIn priority />);
    expect(html).toContain('Priority queue: your plan starts before free scans');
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
    expect(html).toContain('You are number 2 in line');
    expect(html).not.toContain('Analyzing Your Website');
    expect(html).not.toContain('% complete');
  });

  it('hides the queue view when the scan runs', () => {
    const report = {
      status: 'rendering',
      queue: { position: 2, estimatedStartSeconds: 13 },
    } as never;
    const html = render(<ProgressTracker report={report} />);
    expect(html).not.toContain('in line');
    expect(html).toContain('Analyzing Your Website');
  });

  it('hides the queue view when the status has no queue field', () => {
    const html = render(<ProgressTracker report={{ status: 'queued' } as never} />);
    expect(html).not.toContain('in line');
  });
});
