/** Reads the CPU profile of the app: what it did in total, and in its longest blocks. */

/** Not work of the app. */
const IDLE = new Set(['(idle)', '(root)']);

const place = ({ functionName, url, lineNumber }) => {
  const name = functionName || '(no name)';
  if (!url) return name;
  const file = url.replace(/^.*\/node_modules\//, '').replace(/^.*\/dist\//, 'dist/');
  return `${name} ${file}:${lineNumber + 1}`;
};

/** One run can have more than one part, because the probe also writes on the way. */
export const readProfiles = (profiles) => ({
  samples: profiles.flatMap((profile) => readProfile(profile).samples),
});

/** The nodes by id, each with its name and its parent, and the time of every sample. */
export function readProfile(profile) {
  const nodes = new Map(
    profile.nodes.map((node) => [node.id, { name: place(node.callFrame), parent: null }]),
  );
  for (const { id, children = [] } of profile.nodes) {
    for (const child of children) nodes.get(child).parent = nodes.get(id);
  }
  let time = profile.startTime;
  const samples = profile.samples.map((id, i) => {
    time += profile.timeDeltas[i];
    return { at: time, node: nodes.get(id) };
  });
  return { samples };
}

/** From the first function to the one that ran. */
function stackOf(node) {
  const names = [];
  for (let at = node; at; at = at.parent) names.unshift(at.name);
  return names.filter((name) => !IDLE.has(name));
}

function count(names, counts) {
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
}

const top = (counts, all, most) =>
  [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, most)
    .map(([name, samples]) => ({ name, percent: Math.round((1000 * samples) / all) / 10 }));

/**
 * The functions that used the most time: `own` without the functions that they
 * call, `total` with them. In percent of the time when the app did something.
 */
export function busiest({ samples }, most = 12) {
  const own = new Map();
  const total = new Map();
  let busy = 0;
  for (const { node } of samples) {
    const stack = stackOf(node);
    if (!stack.length) continue;
    busy++;
    count(stack.slice(-1), own);
    count(new Set(stack), total);
  }
  return {
    busyPercent: Math.round((100 * busy) / Math.max(1, samples.length)),
    own: top(own, busy, most),
    total: top(total, busy, most),
  };
}

/**
 * The way through the functions during one block: from the start, always the
 * function with the most samples, as long as it has half of all. The last name
 * is where the time went.
 */
export function explainBlock({ samples }, { from, to }) {
  const stacks = samples
    .filter(({ at }) => at >= from && at <= to)
    .map(({ node }) => stackOf(node))
    .filter((stack) => stack.length);
  const path = [];
  for (;;) {
    const depth = path.length;
    const next = new Map();
    const here = stacks.filter((stack) => path.every((name, i) => stack[i] === name));
    count(
      here.filter((stack) => stack[depth]).map((stack) => stack[depth]),
      next,
    );
    const [best] = [...next].sort((a, b) => b[1] - a[1]);
    if (!best || best[1] * 2 < stacks.length) return { samples: stacks.length, path };
    path.push(best[0]);
  }
}
