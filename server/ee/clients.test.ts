import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

import { namesToCreate } from './clients';

describe('namesToCreate', () => {
  it('gives one client for each name, trimmed, without case duplicates, empty and null', () => {
    expect(namesToCreate([' Acme ', 'acme', '', null, 'Beta'])).toEqual(['Acme', 'Beta']);
  });

  it('keeps the first spelling and the order of first sight', () => {
    expect(namesToCreate(['beta', 'Acme', 'BETA', 'ACME'])).toEqual(['beta', 'Acme']);
  });

  it('drops a name of only spaces and gives nothing for an empty list', () => {
    expect(namesToCreate(['   ', '\t'])).toEqual([]);
    expect(namesToCreate([])).toEqual([]);
  });

  it('cuts a name to the client name limit', () => {
    const [name] = namesToCreate(['x'.repeat(200)]);
    expect(name).toHaveLength(120);
  });
});
