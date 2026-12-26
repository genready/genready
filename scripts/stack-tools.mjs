/** The parts of scripts/stack-test.mjs that need no Docker. */
import { BlockList, isIPv4 } from 'node:net';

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
 * The commands of docs/self-host/backup.md for macOS and Linux, in its order.
 * A test compares them with the page.
 */
export const BACKUP_STEPS = {
  dump: ['docker compose exec db pg_dump -U genready -Fc -f /tmp/genready.dump genready'],
  folder: ['NOW=$(date +%Y-%m-%d-%H%M)', 'mkdir "backup-$NOW"'],
  copy: [
    'docker compose cp db:/tmp/genready.dump "backup-$NOW/genready.dump"',
    'docker compose cp app:/app/secrets "backup-$NOW/secrets"',
    'docker compose cp app:/app/data "backup-$NOW/data"',
    'docker compose cp app:/app/uploads "backup-$NOW/uploads"',
    'docker compose cp app:/app/attached_assets/uploads "backup-$NOW/pictures"',
    'cp docker-compose*.yml "backup-$NOW/"',
    'cp .env "backup-$NOW/"',
  ],
  look: [
    'docker compose exec db rm -f /tmp/check.dump',
    'docker compose cp "backup-$NOW/genready.dump" db:/tmp/check.dump',
    'docker compose exec db pg_restore -l /tmp/check.dump',
  ],
  version: [`docker compose exec app node -p "require('./package.json').version"`],
  lookAgain: [
    'ls backup/secrets',
    'docker compose exec db rm -f /tmp/check.dump',
    'docker compose cp backup/genready.dump db:/tmp/check.dump',
    'docker compose exec db pg_restore -l /tmp/check.dump',
  ],
  remove: ['docker compose down -v'],
  setup: ['cp backup/docker-compose*.yml .', 'cp backup/.env .'],
  database: [
    'docker compose up -d --wait db',
    'docker compose cp backup/genready.dump db:/tmp/genready.dump',
    'docker compose exec db pg_restore -U genready -d genready --exit-on-error /tmp/genready.dump',
  ],
  files: [
    'docker compose create',
    'docker compose cp backup/secrets/. app:/app/secrets',
    'docker compose cp backup/data/. app:/app/data',
    'docker compose cp backup/uploads/. app:/app/uploads',
    'docker compose cp backup/pictures/. app:/app/attached_assets/uploads',
    'docker compose run --rm --no-deps --user root app chown -R node:node secrets data uploads attached_assets/uploads',
  ],
  start: ['docker compose up -d --wait --wait-timeout 300'],
};
