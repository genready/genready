import { describe, it, expect } from 'vitest';
import { SourceMapConsumer } from 'source-map-js';
import { COMPILE_HINT, addHintToEntries, withCompileHint } from './compile-hints';

describe('withCompileHint', () => {
  it('puts the hint on the first line', () => {
    const { code } = withCompileHint('console.log(1);');
    expect(code.split('\n')[0]).toBe(COMPILE_HINT);
  });

  it('is idempotent', () => {
    const once = withCompileHint('a();', 'AAAA');
    expect(withCompileHint(once.code, once.mappings)).toEqual(once);
  });

  it('keeps the source map pointing at the same original positions', () => {
    const map = {
      version: 3,
      sources: ['src/a.ts'],
      names: [],
      // generated 1:0 -> src/a.ts 3:2
      mappings: 'AAEE',
    };
    const hinted = withCompileHint('x()', map.mappings);
    const consumer = new SourceMapConsumer({ ...map, mappings: hinted.mappings! } as never);
    expect(consumer.originalPositionFor({ line: 2, column: 0 })).toMatchObject({
      source: 'src/a.ts',
      line: 3,
      column: 2,
    });
  });
});

describe('addHintToEntries', () => {
  it('hints only the entry chunk and shifts its map', () => {
    const bundle = {
      'assets/index-abc.js': {
        type: 'chunk',
        isEntry: true,
        fileName: 'assets/index-abc.js',
        code: 'main()',
        map: null,
      },
      'assets/index-abc.js.map': {
        type: 'asset',
        source: JSON.stringify({ version: 3, mappings: 'AAAA' }),
      },
      'assets/home-def.js': {
        type: 'chunk',
        isEntry: false,
        fileName: 'assets/home-def.js',
        code: 'home()',
      },
    };
    addHintToEntries(bundle);
    expect(bundle['assets/index-abc.js'].code).toBe(`${COMPILE_HINT}\nmain()`);
    expect(JSON.parse(bundle['assets/index-abc.js.map'].source).mappings).toBe(';AAAA');
    expect(bundle['assets/home-def.js'].code).toBe('home()');
  });
});
