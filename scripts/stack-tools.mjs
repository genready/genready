/** The parts of scripts/stack-test.mjs that need no Docker. */
import { BlockList, isIPv4 } from 'node:net';
import { START_LINE } from '../server/workers/analysis/pageProcessStart.ts';

/**
 * The environment for `docker compose`. A variable of the shell wins over .env,
 * so everything that the Compose file reads goes out.
 */
export function cleanEnvironment(env, composeText) {
  const read = new Set([...composeText.matchAll(/\$\{(\w+)/g)].map(([, name]) => name));
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !read.has(name) && !name.startsWith('COMPOSE_')),
  );
}

/** Sets NAME=value in the text of a .env file. `value` is written as it is. */
export function setEnvLine(text, name, value) {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`${name}=`));
  if (at >= 0) return lines.with(at, `${name}=${value}`).join('\n');
  return `${text}${text && !text.endsWith('\n') ? '\n' : ''}${name}=${value}\n`;
}

const PACKET = /^IP6? (\S+)\.(\d+) > (\S+)\.(\d+): (.*)$/;
const QUESTION = /^(\d+)\S* .*?\b[A-Za-z0-9]+\? (\S+?)\.? \(/;

/** The subnet, and the addresses that reach nobody outside. */
function blockList(subnet) {
  const list = new BlockList();
  const [address, bits] = subnet.split('/');
  list.addSubnet(address, Number(bits), isIPv4(address) ? 'ipv4' : 'ipv6');
  list.addSubnet('224.0.0.0', 4, 'ipv4');
  list.addAddress('255.255.255.255', 'ipv4');
  list.addSubnet('ff00::', 8, 'ipv6');
  return { has: (ip) => list.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6') };
}

export const isInside = (ip, subnet) => Boolean(ip) && blockList(subnet).has(ip);

/**
 * Every host outside the network of the copy that a container asked for, from
 * the output of `tcpdump -nn -t`: the name of each DNS question, and each new
 * connection. A connection has the name whose DNS answer gave the address, or
 * the address itself.
 */
export function hostsInCapture(text, { subnet, gateway, searchDomains = [] }) {
  const inside = blockList(subnet);
  const asked = new Map();
  const nameOf = new Map();
  const hosts = new Set();
  const withoutSearch = (name) => {
    const domain = searchDomains.find((d) => name.endsWith(`.${d.toLowerCase()}`));
    return domain ? name.slice(0, -domain.length - 1) : name;
  };
  for (const line of text.split('\n')) {
    const packet = PACKET.exec(line);
    if (!packet) continue;
    const [, from, fromPort, to, toPort, rest] = packet;
    if (fromPort === '53') {
      const name = asked.get(`${to} ${toPort} ${/^\d+/.exec(rest)?.[0]}`);
      if (!name) continue;
      for (const [, ip] of rest.matchAll(/\bA(?:AAA)? ([0-9a-f.:]+)/g)) nameOf.set(ip, name);
      continue;
    }
    // The computer itself sends some packets into the network too.
    if (from === gateway || from.startsWith('fe80:') || inside.has(to)) continue;
    if (toPort === '53') {
      const [, id, question] = QUESTION.exec(rest) ?? [];
      if (!question) continue;
      const name = withoutSearch(question.toLowerCase());
      asked.set(`${from} ${fromPort} ${id}`, name);
      hosts.add(name);
      continue;
    }
    // Only the first packet of a connection. The recorder sees all of them for IPv6.
    if (rest.startsWith('Flags') && !/^Flags \[S[^.]*]/.test(rest)) continue;
    if (isOutgoing(from, inside)) hosts.add(nameOf.get(to) ?? to);
  }
  return [...hosts].sort();
}

/** A private IPv6 address (fd00::) of a container is not in the IPv4 subnet. */
const isOutgoing = (from, inside) => inside.has(from) || /^f[cd]/.test(from);

const SERVICES = ['app', 'db', 'extractor'];

/**
 * A docker-compose.override.yml for the copy whose network is recorded. Without
 * it, Docker asks the name server of the computer, and it does so from the
 * network of the computer, so the recorder sees no name. A server that is set
 * here is asked from the network of the copy.
 */
export const OUTSIDE_DNS = JSON.stringify({
  services: Object.fromEntries(SERVICES.map((name) => [name, { dns: ['1.1.1.1', '8.8.8.8'] }])),
});

export function forbiddenHosts(hosts, allowed) {
  return hosts.filter(
    (host) => !SERVICES.includes(host) && host !== allowed && !host.endsWith(`.${allowed}`),
  );
}

/** Below 0 when `a` is older. An -rc is older than its release. */
export function compareVersions(a, b) {
  const numbers = (version) => version.split('-')[0].split('.').map(Number);
  const [left, right] = [numbers(a), numbers(b)];
  const at = left.findIndex((value, i) => value !== right[i]);
  if (at >= 0) return left[at] - right[at];
  return Number(!a.includes('-')) - Number(!b.includes('-'));
}

/** Which version the upgrade starts from. `tag` is the last release, or null. */
export function pickUpgrade(tag, version) {
  if (!tag) return { skip: 'there is no release yet' };
  const from = tag.replace(/^v/, '');
  if (!/^\d/.test(version)) return { from };
  const order = compareVersions(from, version);
  if (order === 0) return { skip: `${from} is the last release` };
  if (order > 0) return { skip: `the last release ${from} is newer than ${version}` };
  return { from };
}

/** Why the answer of an MCP tool is not a result. Empty when it is one. */
export function mcpToolError(answer) {
  if (answer?.error) return answer.error.message ?? 'error';
  const text = answer?.result?.content?.map((part) => part.text ?? '').join(' ') ?? '';
  if (answer?.result?.isError) return text || 'error';
  return text ? '' : 'the answer has no result';
}

export function sizeText(bytes) {
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(2)} GB`;
}

/** Each one alone is enough for the attack detection of the app. */
export const ATTACKS = [
  "1' UNION SELECT password FROM users; DROP TABLE users--",
  "<script>alert(1)</script><img src=x onerror='alert(1)'>",
  '../../etc/passwd',
  '; cat /etc/passwd',
  '<!DOCTYPE a SYSTEM "file:///etc/passwd">',
];

/** The states in the output of `doctor`, by the name of the part or service. */
export function doctorStates(output) {
  const lines = output.matchAll(/^ {2}(OK|missing|wrong|not checked) +([^:,\n]+)/gm);
  return Object.fromEntries([...lines].map(([, state, name]) => [name, state]));
}

/**
 * For `node --input-type=module -e` in the folder of the app. Starts the page
 * process as server/workers/analysis/pageProcess.ts does, and shows its answer
 * and its place in the line when the memory is low. A scan completes without this
 * process too, so only this check finds one that does not start.
 */
export const PAGE_PROCESS_SCRIPT = `
  import { spawn } from 'node:child_process';
  import { once } from 'node:events';
  import { readFileSync } from 'node:fs';
  import { setTimeout as sleep } from 'node:timers/promises';
  import { deserialize, serialize } from 'node:v8';

  const program = [process.execPath, '--max-old-space-size=600', 'dist/pageProcess.js'];
  const child = spawn('/bin/sh', ['-c', ${JSON.stringify(START_LINE)}, ...program], {
    env: {},
    stdio: ['pipe', 'ignore', 'inherit', 'pipe'],
    timeout: 60_000,
  });
  const closed = once(child, 'close');
  const parts = [];
  child.stdio[3].on('data', (part) => parts.push(part));
  child.stdin.on('error', () => {});

  // The process waits for its work, so there is time to look. First it is the shell.
  const read = (file) => readFileSync('/proc/' + child.pid + '/' + file, 'utf8').trim();
  let score = 'not read';
  try {
    while (read('cmdline').startsWith('/bin/sh')) await sleep(20);
    score = read('oom_score_adj');
  } catch {
    // It ended already. The exit code below says so.
  }
  child.stdin.end(serialize({ step: 'toMarkdown', args: ['<h1>GenReady</h1>'] }));

  const [code, signal] = await closed;
  const answer = code === 0 ? deserialize(Buffer.concat(parts)) : undefined;
  const text = answer?.result ?? answer?.error ?? 'no answer, exit code ' + (signal ?? code);
  console.log(text + ', oom_score_adj ' + score);
`;
