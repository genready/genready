import { describe, it, expect } from 'vitest';
import { busiest, explainBlock, readProfile } from './load-profile.mjs';

const node = (
  id: number,
  functionName: string,
  children: number[] = [],
  url = '/app/dist/index.js',
) => ({
  id,
  children,
  callFrame: { functionName, url, lineNumber: id * 10 - 1 },
});

// (root) > scan > parse > walk, (root) > scan > save, (root) > page
const profile = readProfile({
  startTime: 1000,
  nodes: [
    node(1, '(root)', [2, 3, 4, 8], ''),
    node(2, '(idle)', [], ''),
    node(3, 'scan', [5, 6]),
    node(4, 'page'),
    node(5, 'parse', [7], 'file:///app/node_modules/cheerio/index.js'),
    node(6, 'save'),
    node(7, 'walk'),
    node(8, '(garbage collector)', [], ''),
  ],
  //         1010 1020 1030 1040 1050 1060 1070 1080
  samples: [2, 4, 7, 7, 7, 6, 8, 2],
  timeDeltas: [10, 10, 10, 10, 10, 10, 10, 10],
});

describe('explainBlock', () => {
  it('follows the functions that have most of the time of a block', () => {
    expect(explainBlock(profile, { from: 1025, to: 1065 })).toEqual({
      samples: 4,
      path: ['scan dist/index.js:30', 'parse cheerio/index.js:50', 'walk dist/index.js:70'],
    });
  });

  it('looks only at the time of the block', () => {
    expect(explainBlock(profile, { from: 1015, to: 1022 }).path).toEqual(['page dist/index.js:40']);
    expect(explainBlock(profile, { from: 5000, to: 6000 })).toEqual({ samples: 0, path: [] });
  });
});

describe('busiest', () => {
  it('leaves out the time when the app did nothing', () => {
    const { busyPercent, own, total } = busiest(profile);
    expect(busyPercent).toBe(75);
    expect(own[0]).toEqual({ name: 'walk dist/index.js:70', percent: 50 });
    expect(own.map(({ name }: { name: string }) => name)).toContain('(garbage collector)');
    expect(total[0]).toEqual({ name: 'scan dist/index.js:30', percent: 66.7 });
  });

  it('counts a function that calls itself once', () => {
    const again = readProfile({
      startTime: 0,
      nodes: [node(1, '(root)', [2], ''), node(2, 'walk', [3]), { ...node(2, 'walk'), id: 3 }],
      samples: [3],
      timeDeltas: [1],
    });
    expect(busiest(again).total).toEqual([{ name: 'walk dist/index.js:20', percent: 100 }]);
  });
});
