/** A self-hosted copy in Docker and its visitor, for scripts/stack-test.mjs. */
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { cleanEnvironment, hostsInCapture } from './stack-tools.mjs';

/** Has a package manager, and every run needs this image anyway. */
const RECORDER_IMAGE = 'postgres:16-alpine';

/** Never throws for an exit code. `text` is both outputs. */
export function run(command, args, { cwd, env, seconds = 600 } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      { cwd, env, timeout: seconds * 1000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        // `code` is a text such as ENOENT when the program did not start.
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        const why = err && typeof err.code !== 'number' ? `${err.message}\n` : '';
        resolve({ code, out: stdout.trim(), text: `${why}${stdout}${stderr}`.trim() });
      },
    );
    // Nobody types here, so a command that reads the input must not wait.
    child.stdin?.on('error', () => {}).end();
  });
}

export async function mustRun(command, args, options) {
  const result = await run(command, args, options);
  if (result.code === 0) return result.out;
  throw new Error(`${command} ${args.join(' ')} ended with ${result.code}:\n${result.text}`);
}

export const docker = (...args) => mustRun('docker', args);

const recorderOf = (copy) => `${copy.name}-recorder`;

/**
 * One copy with its own name, folder and volumes, so the test never touches a
 * copy that somebody uses on this computer.
 */
export class Copy {
  constructor({ name, port, version, composeText }) {
    this.name = `genready-stack-test-${name}`;
    this.port = port;
    this.temp = mkdtempSync(path.join(tmpdir(), `${this.name}-`));
    /** Where the commands run. It moves when a command of the guide makes a folder. */
    this.folder = this.temp;
    this.use(version, composeText);
  }

  /** The version and the Compose file for the next command. */
  use(version, composeText) {
    this.write('docker-compose.yml', composeText);
    this.clean = cleanEnvironment(process.env, composeText);
    this.env = {
      ...this.clean,
      GENREADY_VERSION: version,
      GENREADY_PORT: String(this.port),
    };
  }

  write(file, text) {
    writeFileSync(path.join(this.folder, file), text);
  }

  delete(file) {
    rmSync(path.join(this.folder, file), { force: true });
  }

  /** A line of the guide as a person types it. The port and the version come from .env. */
  shell(line, variables = {}) {
    const env = { ...this.clean, COMPOSE_PROJECT_NAME: this.name, ...variables };
    return run('bash', ['-c', line], { cwd: this.folder, env });
  }

  compose(...args) {
    const all = ['compose', '-p', this.name, ...args];
    return run('docker', all, { cwd: this.folder, env: this.env });
  }

  async must(...args) {
    const result = await this.compose(...args);
    if (result.code === 0) return result.out;
    throw new Error(`docker compose ${args.join(' ')} ended with ${result.code}:\n${result.text}`);
  }

  /** The start command of docker-compose.yml. */
  async start(seconds = 300) {
    const from = Date.now();
    const result = await this.compose('up', '-d', '--wait', '--wait-timeout', String(seconds));
    return { ...result, seconds: Math.round((Date.now() - from) / 1000) };
  }

  /** Runs a line in the app container, as the user of the app. */
  sh(line) {
    return this.must('exec', '-T', 'app', 'sh', '-c', line);
  }

  sql(query) {
    return this.must('exec', '-T', 'db', 'psql', '-U', 'genready', '-At', '-c', query);
  }

  logs(...args) {
    return this.compose('logs', '--no-color', '--no-log-prefix', ...args).then(({ text }) => text);
  }

  async inspect(service, format) {
    const id = await this.must('ps', '-aq', service);
    return docker('inspect', '-f', format, id);
  }

  async network() {
    const [network] = JSON.parse(await docker('network', 'inspect', `${this.name}_default`));
    const { Subnet: subnet, Gateway: gateway } = network.IPAM.Config[0];
    return { bridge: `br-${network.Id.slice(0, 12)}`, subnet, gateway };
  }

  url(host = 'localhost') {
    return `http://${host}:${this.port}`;
  }

  /** Removes the containers and the volumes, also the recorder of a run that failed. */
  async down() {
    await run('docker', ['rm', '-f', recorderOf(this)]);
    return this.must('down', '-v', '--remove-orphans', '--timeout', '5');
  }

  async remove() {
    await this.down().catch((err) => console.log(err.message));
    try {
      rmSync(this.temp, { recursive: true, force: true });
    } catch (err) {
      // Files that came out of a container can belong to another user.
      console.log(`      could not delete ${this.temp}: ${err.message}`);
    }
  }
}

/**
 * Records what leaves the network of a copy, with tcpdump on its bridge, from
 * before the containers start. The app does not know about it.
 */
export async function recordNetwork(copy) {
  const { bridge, subnet, gateway } = await copy.network();
  const name = recorderOf(copy);
  const filter = 'udp or (ip6 and tcp) or (tcp[tcpflags] & tcp-syn != 0)';
  const line = `apk add --no-cache tcpdump >&2 && exec tcpdump -nn -t -l -i ${bridge} '${filter}'`;
  const child = spawn('docker', [
    ...['run', '--rm', '--name', name, '--network', 'host'],
    ...['--cap-add', 'NET_ADMIN', '--cap-add', 'NET_RAW'],
    ...['--entrypoint', 'sh', RECORDER_IMAGE, '-c', line],
  ]);
  let packets = '';
  let messages = '';
  let ended = false;
  child.stdout.on('data', (data) => (packets += data));
  child.stderr.on('data', (data) => (messages += data));
  child.on('error', (err) => (messages += err.message));
  child.on('close', () => (ended = true));
  for (let i = 0; i < 120 && !ended && !messages.includes('listening on'); i++) await sleep(500);
  if (!messages.includes('listening on') || ended) {
    await run('docker', ['rm', '-f', name]);
    throw new Error(`The recorder of the network did not start:\n${messages}`);
  }
  return {
    /** The hosts outside, since the start of the recorder. */
    async stop() {
      const resolver = await copy.sh('cat /etc/resolv.conf');
      const searchDomains = /^search (.*)$/m.exec(resolver)?.[1].split(/\s+/) ?? [];
      await sleep(2000);
      // Nobody recorded the requests after that, so an empty list proves nothing.
      if (ended) throw new Error(`The recorder of the network ended early:\n${messages}`);
      await run('docker', ['rm', '-f', name]);
      return hostsInCapture(packets, { subnet, gateway, searchDomains });
    },
  };
}

/** A browser without a screen: it keeps cookies and sends the CSRF token. */
export class Visitor {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
  }

  async call(url, { method = 'GET', headers = {}, json, form } = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(this.base + url, {
      method,
      redirect: 'manual',
      headers: {
        ...(cookie && { cookie }),
        ...(json && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: json ? JSON.stringify(json) : form,
      signal: AbortSignal.timeout(120_000),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const at = pair.indexOf('=');
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const body = Buffer.from(await response.arrayBuffer());
    const { status } = response;
    return { status, headers: response.headers, body, text: body.toString('utf8') };
  }

  /** The answer as JSON in `data`, or null when it is not JSON. */
  async api(url, options) {
    const answer = await this.call(url, options);
    let data = null;
    try {
      data = JSON.parse(answer.text);
    } catch {
      // The status and the text say enough.
    }
    return { ...answer, data };
  }

  async post(url, body, options = {}) {
    const { data } = await this.api('/api/csrf-token');
    const headers = { 'x-csrf-token': data?.csrfToken ?? '' };
    const content = body instanceof FormData ? { form: body } : { json: body };
    return this.api(url, { method: 'POST', headers, ...content, ...options });
  }
}
