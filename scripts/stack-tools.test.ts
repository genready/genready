import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { bundleTo } from '../server/tests/helpers/bundle';
import {
  ATTACKS,
  cleanEnvironment,
  doctorStates,
  forbiddenHosts,
  hostsInCapture,
  isInside,
  mcpToolError,
  OUTSIDE_DNS,
  PAGE_PROCESS_SCRIPT,
  pickUpgrade,
  setEnvLine,
  sizeText,
} from './stack-tools.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

vi.mock('../server/services/securityLogger', () => ({ securityLogger: {} }));
vi.mock('../server/services/ipBlockService', () => ({ ipBlockService: {} }));

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

describe('cleanEnvironment', () => {
  it('removes what would change the Compose file, and keeps the rest', () => {
    const env = {
      PATH: '/bin',
      DOCKER_HOST: 'unix:///run/docker.sock',
      GENREADY_VERSION: '9.9.9',
      GENREADY_PORT: '1',
      POSTGRES_PASSWORD: 'x',
      APP_BASE_URL: 'https://example.com',
      TRUST_PROXY: '2',
      COMPOSE_PROJECT_NAME: 'genready',
      COMPOSE_FILE: 'other.yml',
    };
    expect(cleanEnvironment(env, read('docker-compose.yml'))).toEqual({
      PATH: '/bin',
      DOCKER_HOST: 'unix:///run/docker.sock',
    });
  });
});

describe('setEnvLine', () => {
  it('replaces the line of the name, or adds one', () => {
    expect(setEnvLine('A=1\nB=\nAB=3\n', 'B', "'$x'")).toBe("A=1\nB='$x'\nAB=3\n");
    expect(setEnvLine('A=1\n# B=2\n', 'B', '3')).toBe('A=1\n# B=2\nB=3\n');
    expect(setEnvLine('', 'B', '3')).toBe('B=3\n');
  });

  it('finds the password line in .env.example', () => {
    const lines = setEnvLine(read('.env.example'), 'POSTGRES_PASSWORD', 'x').split('\n');
    expect(lines.filter((line) => line.startsWith('POSTGRES_PASSWORD='))).toEqual([
      'POSTGRES_PASSWORD=x',
    ]);
  });
});

describe('hostsInCapture', () => {
  const network = { subnet: '172.18.0.0/16', gateway: '172.18.0.1', searchDomains: ['corp.net'] };
  const LOOKUP = `
IP 172.18.0.4.45012 > 168.63.129.16.53: 4660+ A? example.com. (29)
IP 172.18.0.4.45013 > 168.63.129.16.53: 4661+ [1au] AAAA? example.com. (40)
IP 168.63.129.16.53 > 172.18.0.4.45012: 4660 3/0/0 CNAME a.cdn.net., A 104.18.26.120, A 104.18.27.120 (61)
IP 168.63.129.16.53 > 172.18.0.4.45013: 4661 1/0/1 AAAA 2606:4700::6812:1a78 (57)
`;

  it('names a connection after the lookup that gave its address', () => {
    const text = `${LOOKUP}IP 172.18.0.4.51000 > 104.18.27.120.443: Flags [S], seq 1, win 64240, length 0
IP6 fd00::4.51001 > 2606:4700::6812:1a78.443: Flags [S], seq 1, win 64240, length 0`;
    expect(hostsInCapture(text, network)).toEqual(['example.com']);
  });

  it('shows the address when no lookup gave it', () => {
    const text = `${LOOKUP}IP 172.18.0.4.51000 > 203.0.113.7.443: Flags [S], seq 1, length 0
IP 172.18.0.4.51000 > 198.51.100.7.123: NTPv4, Client, length 48`;
    expect(hostsInCapture(text, network)).toEqual(['198.51.100.7', '203.0.113.7', 'example.com']);
  });

  it('shows a name that was only looked up', () => {
    const text = 'IP 172.18.0.4.40000 > 1.1.1.1.53: 7+ HTTPS? Analytics.hdrobots.com. (40)';
    expect(hostsInCapture(text, network)).toEqual(['analytics.hdrobots.com']);
  });

  it('removes the search domain that the resolver of the computer adds', () => {
    const text = 'IP 172.18.0.4.40000 > 1.1.1.1.53: 7+ A? extractor.corp.net. (40)';
    expect(hostsInCapture(text, network)).toEqual(['extractor']);
  });

  it('leaves out the traffic inside the network and of the computer itself', () => {
    const text = `
IP 172.18.0.1.39000 > 172.18.0.4.5000: Flags [S], seq 1, length 0
IP 172.18.0.4.39000 > 172.18.0.2.5432: Flags [S], seq 1, length 0
IP 172.18.0.1.5353 > 224.0.0.251.5353: 0 PTR (QM)? _ipps._tcp.local. (45)
IP 172.18.0.1.40000 > 239.255.255.250.1900: UDP, length 175
IP6 fe80::42:acff.5353 > ff02::fb.5353: 0 PTR (QM)? _ipps._tcp.local. (45)
IP 104.18.27.120.443 > 172.18.0.4.51000: UDP, length 10
tcpdump: listening on br-1, link-type EN10MB (Ethernet), snapshot length 262144 bytes
`;
    expect(hostsInCapture(text, network)).toEqual([]);
  });
});

describe('isInside', () => {
  it('knows the addresses of a network', () => {
    expect(isInside('172.18.0.1', '172.18.0.0/16')).toBe(true);
    expect(isInside('172.19.0.1', '172.18.0.0/16')).toBe(false);
    expect(isInside('', '172.18.0.0/16')).toBe(false);
  });
});

describe('OUTSIDE_DNS', () => {
  it('is for every service of the Compose file', () => {
    const { services } = parse(readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8'));
    const override = parse(OUTSIDE_DNS).services;
    expect(Object.keys(override).sort()).toEqual(Object.keys(services).sort());
    for (const { dns } of Object.values<{ dns: string[] }>(override)) {
      expect(dns.length).toBeGreaterThan(0);
      // An address of the computer itself would hide the questions again.
      for (const server of dns) expect(server).not.toMatch(/^(127|10|172|192)\./);
    }
  });
});

describe('forbiddenHosts', () => {
  it('allows the host of the page and names below it, nothing else', () => {
    const hosts = ['example.com', 'www.example.com', 'app', 'extractor', 'db'];
    expect(forbiddenHosts(hosts, 'example.com')).toEqual([]);
    const others = ['genready.ai', 'notexample.com', '203.0.113.7', 'example.com.evil.net'];
    expect(forbiddenHosts([...hosts, ...others], 'example.com')).toEqual(others);
  });
});

describe('pickUpgrade', () => {
  it('starts from the last release', () => {
    expect(pickUpgrade('v0.1.0', 'stack-test')).toEqual({ from: '0.1.0' });
    expect(pickUpgrade('v0.1.0', '0.1.1-rc.1')).toEqual({ from: '0.1.0' });
    expect(pickUpgrade('v0.9.0', '0.10.0')).toEqual({ from: '0.9.0' });
  });

  it('says why there is nothing to upgrade from', () => {
    expect(pickUpgrade(null, '0.1.0')).toEqual({ skip: 'there is no release yet' });
    expect(pickUpgrade('v0.1.0', '0.1.0').skip).toMatch(/0\.1\.0/);
    expect(pickUpgrade('v0.2.0', '0.1.1').skip).toMatch(/newer/);
  });
});

describe('mcpToolError', () => {
  it('is empty only for an answer of the tool', () => {
    expect(mcpToolError({ result: { content: [{ type: 'text', text: 'Score 71' }] } })).toBe('');
    expect(mcpToolError({ result: { isError: true, content: [{ text: 'no server' }] } })).toBe(
      'no server',
    );
    expect(mcpToolError({ error: { message: 'not valid' } })).toBe('not valid');
    expect(mcpToolError(null)).toMatch(/no result/);
  });
});

describe('sizeText', () => {
  it('gives MB and GB', () => {
    expect(sizeText(43_400_000)).toBe('43 MB');
    expect(sizeText(1_540_000_000)).toBe('1.54 GB');
  });
});

describe('doctorStates', () => {
  it('reads the state of each part and service', () => {
    const output = `What GenReady needs
  OK           Database
  wrong        Text extractor
               It does not answer. Look at its messages with: docker compose logs extractor
  not checked  Tables

Optional services (set the names in the file .env)
  missing      Groq: not needed, one AI key is enough.
  missing      Email (Resend), free or with a free plan

1 thing above must be corrected.`;
    expect(doctorStates(output)).toEqual({
      Database: 'OK',
      'Text extractor': 'wrong',
      Tables: 'not checked',
      Groq: 'missing',
      'Email (Resend)': 'missing',
    });
  });

  it('is empty when the command did not run', () => {
    expect(doctorStates('service "app" is not running')).toEqual({});
  });
});

describe('ATTACKS', () => {
  it.each(ATTACKS)('the app refuses a request with %j', async (q: string) => {
    const { AttackDetector } = await import('../server/services/attackDetector');
    const { recommendedAction } = await new AttackDetector().detectAttack({
      path: '/api/stack-test',
      query: { q },
    });
    expect(recommendedAction).toBe('block');
  });
});

describe('PAGE_PROCESS_SCRIPT', { timeout: 60_000 }, () => {
  it('shows the answer of the page process of a build, or why there is none', async () => {
    const entry = { pageProcess: 'server/workers/analysis/pageProcess.entry.ts' };
    const folder = await bundleTo('genready-stack-page-', entry);
    const args = ['--input-type=module', '-e', PAGE_PROCESS_SCRIPT];
    const run = () => spawnSync(process.execPath, args, { cwd: folder, encoding: 'utf8' }).stdout;
    try {
      expect(run()).toBe('# GenReady, oom_score_adj 1000\n');
      writeFileSync(path.join(folder, 'dist/pageProcess.js'), 'process.exit(3)');
      expect(run()).toMatch(/^no answer, exit code 3/);
      rmSync(path.join(folder, 'dist/pageProcess.js'));
      expect(run()).toMatch(/^no answer, exit code 1/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
