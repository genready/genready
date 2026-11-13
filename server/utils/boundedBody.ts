/**
 * Reading a response body without trusting the other side to be reasonable.
 *
 * fetchWithTimeout's timer stops once the headers arrive, so `response.text()`
 * on a body that is huge or drips in slowly holds the request, and its memory,
 * open for as long as the remote server likes. Every fetch of a third-party
 * file should read through here instead.
 */

/** One read from the body, or a rejection once `deadline` passes. */
function readBefore(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  const remaining = deadline - Date.now();
  const expired = new Error('Body read timeout');
  if (remaining <= 0) return Promise.reject(expired);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(expired), remaining);
  });
  return Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer));
}

/**
 * Reads at most `maxBytes` of the body as raw bytes, before `deadline`.
 * Past the cap the rest is cancelled and `truncated` is true (the bytes
 * returned are then incomplete); past the deadline it throws.
 */
export async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  deadline: number,
): Promise<{ bytes: Buffer; truncated: boolean }> {
  if (!response.body) return { bytes: Buffer.alloc(0), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await readBefore(reader, deadline);
      if (done) break;
      const room = maxBytes - received;
      if (value.byteLength > room) {
        chunks.push(value.subarray(0, room));
        void reader.cancel().catch(() => undefined);
        return { bytes: Buffer.concat(chunks), truncated: true };
      }
      received += value.byteLength;
      chunks.push(value);
    }
  } catch (error) {
    reader.cancel().catch(() => undefined);
    throw error;
  }
  return { bytes: Buffer.concat(chunks), truncated: false };
}

/**
 * Reads at most `maxBytes` of the body, decoded as UTF-8, before `deadline`
 * (a `Date.now()` timestamp). Past the cap the rest of the body is cancelled
 * and `truncated` is true; past the deadline it throws.
 */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
  deadline: number,
): Promise<{ body: string; truncated: boolean }> {
  if (!response.body) return { body: '', truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await readBefore(reader, deadline);
      if (done) break;
      const room = maxBytes - received;
      if (value.byteLength > room) {
        body += decoder.decode(value.subarray(0, room), { stream: true });
        // Not awaited, same as the error path: a stalled body may never settle its
        // cancel, and the deadline must still hold.
        void reader.cancel().catch(() => undefined);
        return { body: body + decoder.decode(), truncated: true };
      }
      received += value.byteLength;
      body += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    // Not awaited: a stalled body may never settle its cancel either.
    reader.cancel().catch(() => undefined);
    throw error;
  }
  return { body: body + decoder.decode(), truncated: false };
}
