import { describe, it, expect } from 'vitest';
import { readBoundedBytes } from '../utils/boundedBody';

/** A body of `total` bytes, served in 64 KiB chunks, recording a cancel. */
function streamed(total: number) {
  const chunk = new Uint8Array(64 * 1024).fill(0x61);
  const state = { cancelled: false, sent: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent >= total) {
        controller.close();
        return;
      }
      const size = Math.min(chunk.byteLength, total - state.sent);
      state.sent += size;
      controller.enqueue(chunk.subarray(0, size));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(stream, { status: 200 }), state };
}

describe('readBoundedBytes', () => {
  it('returns the whole body as bytes when it fits', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const { bytes, truncated } = await readBoundedBytes(new Response(png), 1024, Date.now() + 5000);
    expect(truncated).toBe(false);
    expect([...bytes]).toEqual([...png]);
  });

  it('stops reading and cancels the body past the cap', async () => {
    const { response, state } = streamed(8 * 1024 * 1024);
    const { bytes, truncated } = await readBoundedBytes(response, 100_000, Date.now() + 5000);
    expect(truncated).toBe(true);
    expect(bytes.byteLength).toBeLessThanOrEqual(100_000);
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(8 * 1024 * 1024);
  });

  it('throws once the deadline passes on a body that never ends', async () => {
    const stalled = new Response(
      new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }),
    );
    await expect(readBoundedBytes(stalled, 1024, Date.now() + 50)).rejects.toThrow(
      'Body read timeout',
    );
  });

  it('returns no bytes for a response without a body', async () => {
    const { bytes, truncated } = await readBoundedBytes(
      new Response(null, { status: 204 }),
      1024,
      Date.now() + 5000,
    );
    expect(bytes.byteLength).toBe(0);
    expect(truncated).toBe(false);
  });
});
