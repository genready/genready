/**
 * The setup check of a self-hosted copy: `node dist/cli.js doctor` in the
 * container, `npm run doctor` in a clone. People post its output in public
 * issues, so it has no value of a setting, only names and fixed sentences.
 */
import path from 'node:path';
import { INSTALL_HELP_URL, SERVICES, type Service } from './services';
import { checkParts, type PartResult } from './parts';
import { inDocker } from './secrets';
import type { CheckResult, ServiceState } from './serviceRequests';
import { checkSettings, type SettingNote } from './settingsCheck';

type ServiceResult = CheckResult & { service: Service };

/** A missing AI key is no gap when another one is set. */
const isGap = ({ service, state }: ServiceResult, hasAi: boolean) =>
  state === 'missing' && !(service.group === 'ai' && hasAi);

const INDENT = ' '.repeat(15);
const row = (state: ServiceState | 'note', text: string) => `  ${state.padEnd(13)}${text}`;

function partLines({ name, state, message }: PartResult): string[] {
  if (state === 'OK') return [row(state, name)];
  return [row(state, name), `${INDENT}${message}`, `${INDENT}Help: ${INSTALL_HELP_URL}`];
}

function serviceLines(result: ServiceResult, hasAi: boolean): string[] {
  const { state, message } = result;
  const { name, unlocks, free, docs } = result.service;
  if (state === 'OK') return [row(state, name)];
  if (state !== 'missing') {
    return [row(state, name), `${INDENT}${message}`, `${INDENT}Help: ${docs}`];
  }
  if (!isGap(result, hasAi)) {
    return [row(state, `${name}: not needed, one AI key is enough.`), `${INDENT}How: ${docs}`];
  }
  return [
    row(state, `${name}, ${free ? 'free or with a free plan' : 'paid'}`),
    `${INDENT}Adds: ${unlocks}.`,
    `${INDENT}${message} How: ${docs}`,
  ];
}

const things = (count: number) => (count === 1 ? '1 thing' : `${count} things`);

function summary(broken: number, gaps: number, unclear: boolean, docker: boolean): string[] {
  const lines = [
    broken
      ? `${things(broken)} above must be corrected.`
      : 'GenReady has everything that it needs.',
  ];
  if (gaps) lines.push(`Optional services that are not set up: ${gaps}. You do not need them.`);
  if (unclear) lines.push('A service that is not checked can still work.');
  if (broken || gaps) {
    lines.push(
      docker
        ? 'After a change in .env, run: docker compose up -d --wait --wait-timeout 300'
        : 'After a change in .env, start GenReady again.',
    );
  }
  return lines;
}

/** With an empty line before it. Nothing when it has no lines. */
const section = (title: string, lines: string[]) => (lines.length ? ['', title, ...lines] : []);

const settingLine = ({ state, message }: SettingNote) => row(state, message);

/** Prints the result. Returns the exit code: 0 when only optional services are missing. */
export async function runDoctor(out: (line: string) => void): Promise<number> {
  const docker = inDocker();
  const [parts, services] = await Promise.all([
    checkParts(),
    Promise.all(SERVICES.map(async (service) => ({ service, ...(await service.check()) }))),
  ]);
  const settings = checkSettings({
    env: process.env,
    docker,
    file: path.resolve('.env'),
    // The line of the service says the same.
  }).filter(({ message }) => !services.some((service) => service.message === message));
  const hasAi = services.some(
    ({ service, state }) => service.group === 'ai' && state !== 'missing',
  );
  const gaps = services.filter((one) => isGap(one, hasAi)).length;
  const unclear = services.some(({ state }) => state === 'not checked');
  const needed = parts.filter(({ optional }) => !optional);
  const others = parts.filter(({ optional }) => optional);
  const broken =
    needed.filter(({ state }) => state === 'missing' || state === 'wrong').length +
    [...services, ...settings].filter(({ state }) => state === 'wrong').length;

  out(
    [
      'What GenReady needs',
      ...needed.flatMap(partLines),
      ...section('Parts that you can add', others.flatMap(partLines)),
      ...section('Settings', settings.map(settingLine)),
      ...section(
        'Optional services (set the names in the file .env)',
        services.flatMap((service) => serviceLines(service, hasAi)),
      ),
      '',
      ...summary(broken, gaps, unclear, docker),
    ].join('\n'),
  );
  return broken ? 1 : 0;
}
