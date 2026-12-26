import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { recordNetwork } from './stack-copy.mjs';

const copy = {
  name: 'copy',
  network: async () => ({ bridge: 'br-1', subnet: '172.18.0.0/16', gateway: '172.18.0.1' }),
  sh: async () => 'nameserver 127.0.0.11',
};

describe('recordNetwork', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'fake-docker-'));
    vi.stubEnv('PATH', `${folder}:${process.env.PATH}`);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  });
  /** What `docker run` does after its first line. */
  const recorder = (then: string) =>
    writeFileSync(
      path.join(folder, 'docker'),
      `#!/bin/sh\n[ "$1" = run ] || exit 0\necho 'tcpdump: listening on br-1' >&2\n${then}\n`,
      { mode: 0o755 },
    );

  it('gives the hosts when it ran until the end', async () => {
    recorder('exec sleep 8');
    await expect((await recordNetwork(copy)).stop()).resolves.toEqual([]);
  }, 30_000);

  it('fails when the recorder ended early, because it missed the later requests', async () => {
    recorder('sleep 1\necho "tcpdump: the network is down" >&2\nexit 1');
    const recording = await recordNetwork(copy);
    await expect(recording.stop()).rejects.toThrow(/ended early[^]*network is down/);
  }, 30_000);
});
