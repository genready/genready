/**
 * Mistakes in the settings of a self-hosted copy that no start message shows.
 * Settings are read, never changed, and no text repeats a value.
 */
import { readFileSync } from 'node:fs';
import { checkAddress } from '../utils/ownAddress';
import { checkTrustProxy } from '../utils/trustProxy';
import { hasSecondName, secondNameText } from './envValues';

export interface SettingNote {
  /** `wrong` stops a feature or the start. A `note` is only good to know. */
  state: 'wrong' | 'note';
  message: string;
}

interface Settings {
  env: Record<string, string | undefined>;
  docker: boolean;
  /** Where a clone has its .env. A container does not see the file. */
  file: string;
}

const wrong = (message: string): SettingNote => ({ state: 'wrong', message });
const note = (message: string): SettingNote => ({ state: 'note', message });

/** Only names in capital letters: a line can also be a key that someone put there without a name. */
const LINE = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=(.*)$/gm;

function readLines(file: string): [name: string, value: string][] | null {
  try {
    return [...readFileSync(file, 'utf8').matchAll(LINE)].map(([, name, value]) => [name, value]);
  } catch {
    return null;
  }
}

function fileNotes({ env, docker, file }: Settings): SettingNote[] {
  const lines = readLines(file);
  // The environment of a container has little besides .env. The one of a person has much more.
  const inContainer = docker ? Object.entries(env) : [];
  const values = lines ?? inContainer.map(([name, value = '']) => [name, value] as const);
  const merged = new Set(values.filter(([, value]) => hasSecondName(value)).map(([name]) => name));
  const names = (lines ?? []).map(([name]) => name);
  const repeated = [...new Set(names)].flatMap((name) => {
    const times = names.filter((one) => one === name).length;
    return times > 1
      ? [note(`${name} is ${times} times in .env. Only the last one counts. Delete the others.`)]
      : [];
  });
  return [...repeated, ...[...merged].map((name) => wrong(secondNameText(name)))];
}

/** The text of the start error, or null. */
function startProblem(check: () => void): string | null {
  try {
    check();
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function addressNotes({ env, docker }: Settings): SettingNote[] {
  const notes: SettingNote[] = [];
  let address: URL | null = null;
  const addressProblem = startProblem(() => {
    address = new URL(checkAddress(env.APP_BASE_URL));
  });
  const proxyProblem = startProblem(() => checkTrustProxy(env.TRUST_PROXY));
  if (addressProblem) notes.push(wrong(addressProblem));
  if (proxyProblem) notes.push(wrong(proxyProblem));
  if (!address) return notes;

  const { protocol, hostname } = address as URL;
  const local = LOCAL_HOSTS.includes(hostname);
  if (protocol === 'http:' && !local) {
    notes.push(
      note(
        'APP_BASE_URL starts with http:// and is not localhost, so passwords go over the network without encryption. Put a reverse proxy with HTTPS in front of GenReady, then write the https:// address in APP_BASE_URL.',
      ),
    );
  }
  // docker-compose.yml sets 1. That is safe there, because only this computer can open the port.
  const harmless = ['', '0', 'loopback', ...(docker ? ['1'] : [])];
  if (local && !proxyProblem && !harmless.includes(env.TRUST_PROXY ?? '')) {
    notes.push(
      note(
        'TRUST_PROXY is set, but APP_BASE_URL is on localhost, so there seems to be no proxy. Without a proxy a visitor can send any IP address and get around the limits. Delete TRUST_PROXY, or write the address of your proxy in APP_BASE_URL.',
      ),
    );
  }
  return notes;
}

function signupNotes(value = ''): SettingNote[] {
  if (value.trim() === '1') {
    return [
      note(
        'SIGNUP_OPEN is on. Everyone who can open GenReady can create an account. When all people have one, delete the line.',
      ),
    ];
  }
  if (['', '0'].includes(value.trim())) return [];
  return [
    note(
      'SIGNUP_OPEN has a value that is not 1, so sign-up is closed. Set SIGNUP_OPEN=1 to open it.',
    ),
  ];
}

export function checkSettings(settings: Settings): SettingNote[] {
  return [
    ...fileNotes(settings),
    ...addressNotes(settings),
    ...signupNotes(settings.env.SIGNUP_OPEN),
  ];
}
