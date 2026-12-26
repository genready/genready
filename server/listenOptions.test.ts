import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { listenOptions } from './listenOptions';

describe('the options of the port', () => {
  it('has room for a wave of new connections', () => {
    // Node asks for 511 places. A connection that finds no place waits for its next try.
    expect(listenOptions({}).backlog).toBe(4096);
  });

  it('is only for this computer, on port 5000, without settings', () => {
    expect(listenOptions({})).toMatchObject({ port: 5000, host: '127.0.0.1' });
  });

  it('takes the port and the host from the settings', () => {
    expect(listenOptions({ PORT: '8080', HOST: '0.0.0.0' })).toMatchObject({
      port: 8080,
      host: '0.0.0.0',
    });
  });

  it('is what the server uses', () => {
    const index = readFileSync(path.resolve(import.meta.dirname, 'index.ts'), 'utf8');
    expect(index).toMatch(/const options = listenOptions\(process\.env\);/);
    expect(index).toMatch(/\.listen\(options,/);
  });
});
