import { createHash } from 'node:crypto';

const CONTEXT = 3;
/** Above this many table cells we skip the LCS and replace the whole file. */
const MAX_LCS_CELLS = 1_000_000;

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Split like the robots guard does. A final line break does not add an empty line. */
function toLines(text: string): string[] {
  text = text.replace(/^\uFEFF/, '');
  if (text === '') return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

type Op = { t: ' ' | '-' | '+'; s: string };

function diffOps(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_LCS_CELLS) {
    return [...a.map((s): Op => ({ t: '-', s })), ...b.map((s): Op => ({ t: '+', s }))];
  }
  // lcs[i][j] = LCS length of a[i..] and b[j..]
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: ' ', s: a[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
      ops.push({ t: '-', s: a[i++] });
    } else {
      ops.push({ t: '+', s: b[j++] });
    }
  }
  while (i < n) ops.push({ t: '-', s: a[i++] });
  while (j < m) ops.push({ t: '+', s: b[j++] });
  return ops;
}

/** Line endings and one leading BOM do not count as a difference. */
export function normalizeText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n');
}

/** A line-based unified diff with 3 lines of context. Empty string when nothing differs. */
export function unifiedDiff(before: string, after: string, name: string): string {
  const ops = diffOps(toLines(before), toLines(after));
  if (!ops.some((o) => o.t !== ' ')) return '';

  // Positions of changes, then merge changes whose context overlaps.
  const ranges: Array<[number, number]> = [];
  ops.forEach((o, idx) => {
    if (o.t === ' ') return;
    const start = Math.max(0, idx - CONTEXT);
    const end = Math.min(ops.length, idx + CONTEXT + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1]) last[1] = end;
    else ranges.push([start, end]);
  });

  // Line numbers (1-based) at each op index.
  const aAt: number[] = [];
  const bAt: number[] = [];
  let ai = 1;
  let bi = 1;
  for (const o of ops) {
    aAt.push(ai);
    bAt.push(bi);
    if (o.t !== '+') ai++;
    if (o.t !== '-') bi++;
  }

  const out = [`--- ${name} (now)`, `+++ ${name} (after)`];
  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end);
    const aCount = slice.filter((o) => o.t !== '+').length;
    const bCount = slice.filter((o) => o.t !== '-').length;
    // Unified format: an empty side starts at the line before the hunk.
    const aStart = aCount === 0 ? aAt[start] - 1 : aAt[start];
    const bStart = bCount === 0 ? bAt[start] - 1 : bAt[start];
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const o of slice) out.push(o.t + o.s);
  }
  return out.join('\n') + '\n';
}
