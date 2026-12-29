/** The commands of the README and of the guide, word for word, for scripts/stack-test.mjs. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { commands } from './docs-test.mjs';
import { docker, Visitor } from './stack-copy.mjs';
import {
  addData,
  check,
  checkData,
  createFirstAccount,
  follow,
  need,
  newAccount,
  options,
  VERSION,
} from './stack-steps.mjs';
import { doctorStates } from './stack-tools.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
/** Only this address: a page with a typing error in it must fail. */
const DOWNLOAD =
  'curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml';
const install = (marker) => commands('docs/self-host/install.md', marker);
const upgrade = (marker) => commands('docs/self-host/upgrade.md', marker);

/**
 * The file and the images of this commit are not published, so these two
 * commands cannot run as they are. With --published, all of them do.
 */
function withThisBuild(lines) {
  if (options.published) return lines;
  return lines.map((line) => {
    const other = line
      .split(' && ')
      .map((command) => {
        if (command === DOWNLOAD) return `cp '${ROOT}/docker-compose.yml' .`;
        return command === 'docker compose pull' ? 'docker compose pull db' : command;
      })
      .join(' && ');
    if (other !== line) console.log(`      not word for word: "${line}" runs as "${other}"`);
    return other;
  });
}

/** `released` is the version of the last release, only with --published. */
export async function followGuide(copy, released) {
  // A person has neither of them. The port keeps a copy on this computer safe.
  const variables = {
    GENREADY_PORT: String(copy.port),
    ...(!options.published && { GENREADY_VERSION: VERSION }),
  };
  const type = (lines) => follow(copy, lines, variables);

  await type(install('check-docker'));
  // In one shell, because `cd` counts only there.
  const quickStart = withThisBuild(commands('README.md', 'quick-start'));
  await type([['set -e', ...quickStart].join('\n')]);
  copy.folder = path.join(copy.folder, 'genready');
  need(
    'the folder genready has the Compose file',
    true,
    existsSync(path.join(copy.folder, 'docker-compose.yml')),
  );
  const account = newAccount();
  const visitor = new Visitor(copy.url());
  await createFirstAccount(visitor, account);
  const data = await addData(copy, visitor);

  const [status] = await type(install('status'));
  check('the table shows that the app is healthy', /\bapp\b.*\(healthy\)/, status);
  const [messages] = await type(install('messages'));
  check('the app has messages', /self-hosted copy of GenReady/, messages);
  const [doctor] = await type(install('doctor'));
  check('the setup check finds the database', 'OK', doctorStates(doctor).Database);

  await type(withThisBuild(upgrade('upgrade')));
  const [version] = await type(upgrade('version'));
  check('the command shows the version', released ?? /^\d+\.\d+\.\d+/, version);
  await checkData(copy, visitor, account, data);

  await type(install('stop'));
  await type(install('start'));
  await checkData(copy, visitor, account, data);

  await type(install('remove'));
  const label = `label=com.docker.compose.project=${copy.name}`;
  check('no data is left', '', await docker('volume', 'ls', '-q', '--filter', label));
}
