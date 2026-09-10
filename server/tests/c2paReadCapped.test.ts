import { describe, it, expect } from 'vitest';
import { readCappedBytes } from '../services/c2paService';

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]);
      else controller.close();
    },
  });
}

describe('readCappedBytes', () => {
  it('stops reading once the cap is reached instead of buffering the whole body', async () => {
    const chunk = new Uint8Array(100_000).fill(7);
    let cancelled = false;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });

    const bytes = await readCappedBytes(stream, 150_000);

    expect(bytes.length).toBe(150_000);
    expect(cancelled).toBe(true);
  });

  it('returns the whole body when it is smaller than the cap', async () => {
    const bytes = await readCappedBytes(streamOf([new Uint8Array([1, 2, 3])]), 1024);

    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it('returns empty bytes for a null body', async () => {
    const bytes = await readCappedBytes(null, 1024);

    expect(bytes.length).toBe(0);
  });
});
