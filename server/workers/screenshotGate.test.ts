import { describe, it, expect, vi } from 'vitest';
import { createScreenshotGate } from './screenshotGate';

const DAY = 24 * 60 * 60 * 1000;

describe('createScreenshotGate', () => {
  // The worker starts a capture and marks the report complete before it ends.
  // The report page then asked for its own capture: two paid calls per scan.
  it('gives a second caller the capture already running for that report', async () => {
    let finish!: (url: string | null) => void;
    const capture = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          finish = resolve;
        }),
    );
    const gate = createScreenshotGate(capture);

    const first = gate('https://a.test', 'r1');
    const second = gate('https://a.test', 'r1');
    finish('/uploads/screenshots/r1.png');

    expect(await first).toBe('/uploads/screenshots/r1.png');
    expect(await second).toBe('/uploads/screenshots/r1.png');
    expect(capture).toHaveBeenCalledTimes(1);
  });

  // A failed capture left screenshotUrl null, so every page view polled the
  // endpoint 6 times and each poll paid for a new capture.
  it('does not capture again for a day after a failure', async () => {
    let now = 0;
    const capture = vi.fn(async () => null);
    const gate = createScreenshotGate(capture, { now: () => now });

    expect(await gate('https://a.test', 'r1')).toBeNull();
    now += DAY - 1;
    expect(await gate('https://a.test', 'r1')).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);

    now += 1;
    await gate('https://a.test', 'r1');
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('keeps reports apart', async () => {
    const capture = vi.fn(async (_url: string, id: string) => `/uploads/screenshots/${id}.png`);
    const gate = createScreenshotGate(capture);

    await Promise.all([gate('https://a.test', 'r1'), gate('https://b.test', 'r2')]);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('forgets the oldest failures when the list is full', async () => {
    const capture = vi.fn(async () => null);
    const gate = createScreenshotGate(capture, { maxFailures: 2 });

    await gate('u', 'r1');
    await gate('u', 'r2');
    await gate('u', 'r3');
    await gate('u', 'r1');
    expect(capture).toHaveBeenCalledTimes(4);
  });

  // Security audit run-3: cached clones of one page are new report ids. Keyed
  // by report id, each clone paid for its own capture.
  it('shares one capture between reports with the same key', async () => {
    let finish!: (url: string | null) => void;
    const capture = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          finish = resolve;
        }),
    );
    const gate = createScreenshotGate(capture);

    const first = gate('https://a.test', 'r1', 'https://a.test|h');
    const second = gate('https://a.test', 'r2', 'https://a.test|h');
    finish('/uploads/screenshots/r1.png');

    expect(await second).toBe('/uploads/screenshots/r1.png');
    expect(await first).toBe('/uploads/screenshots/r1.png');
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('remembers a failure for every report with the same key', async () => {
    const capture = vi.fn(async () => null);
    const gate = createScreenshotGate(capture);

    expect(await gate('https://a.test', 'r1', 'https://a.test|h')).toBeNull();
    expect(await gate('https://a.test', 'r2', 'https://a.test|h')).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
