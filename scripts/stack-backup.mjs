/** Backup and restore with the commands of the guide, for scripts/stack-test.mjs. */
import { randomUUID } from 'node:crypto';
import { readdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { docker, Visitor } from './stack-copy.mjs';
import {
  addData,
  check,
  checkData,
  createFirstAccount,
  need,
  newAccount,
  scan,
  start,
  VERSION,
} from './stack-steps.mjs';
import { BACKUP_STEPS } from './stack-tools.mjs';

const MARK = 'uploads/stack-test.txt';
const CONTENTS =
  /^(?=[^]*Archive created at)(?=[^]*TABLE public domains )(?=[^]*TABLE public users )/;

/** One after the other, as a person does. Gives back what each one showed. */
async function follow(copy, lines, variables) {
  const shown = [];
  for (const line of lines) {
    const { code, text } = await copy.shell(line, variables);
    if (code) console.log(text);
    need(`the guide: ${line.replaceAll('\n', '; ')}`, 0, code);
    shown.push(text);
  }
  return shown;
}

async function makeBackup(copy) {
  const [dump] = await follow(copy, BACKUP_STEPS.dump);
  check('the command for the database shows nothing', '', dump);
  // These two lines need the same shell.
  await follow(copy, [BACKUP_STEPS.folder.join('\n')]);
  const folder = readdirSync(copy.folder).find((name) => /^backup-[\d-]{15}$/.test(name));
  need('the folder has the date and the time in its name', 'string', typeof folder);
  const variables = { NOW: folder.replace('backup-', '') };
  await follow(copy, BACKUP_STEPS.copy, variables);
  const looked = await follow(copy, BACKUP_STEPS.look, variables);
  check('the file of the database has its time and the tables', CONTENTS, looked.at(-1));
  const [version] = await follow(copy, BACKUP_STEPS.version);
  check('the guide: the version of the copy', /^\d+\.\d+\.\d+/, version);
  return path.join(copy.folder, folder);
}

async function restore(copy) {
  const looked = await follow(copy, BACKUP_STEPS.lookAgain);
  check('the backup has secrets.json', 'secrets.json', looked[0]);
  check('the backup has its time and the tables', CONTENTS, looked.at(-1));
  await follow(copy, BACKUP_STEPS.remove);
  const label = `label=com.docker.compose.project=${copy.name}`;
  need('no data is left', '', await docker('volume', 'ls', '-q', '--filter', label));
  // As on a new computer, where only the backup is there. Its .env has the version.
  for (const file of ['docker-compose.yml', '.env']) copy.delete(file);
  await follow(copy, BACKUP_STEPS.setup);
  const shown = await follow(copy, BACKUP_STEPS.database);
  check('the command that puts the database back shows nothing', '', shown.at(-1));
  await follow(copy, BACKUP_STEPS.files);
  await follow(copy, BACKUP_STEPS.start);
}

export async function backupAndRestore(copy) {
  const settings = {
    GENREADY_PORT: copy.port,
    GENREADY_VERSION: VERSION,
    POSTGRES_PASSWORD: randomUUID(),
  };
  const lines = Object.entries(settings).map(([name, value]) => `${name}=${value}\n`);
  copy.write('.env', lines.join(''));
  await start(copy, 'a copy with its own password for the database starts');
  const account = newAccount();
  const visitor = new Visitor(copy.url());
  await createFirstAccount(visitor, account);
  const data = await addData(copy, visitor);
  await copy.sh(`echo kept > ${MARK}`);

  renameSync(await makeBackup(copy), path.join(copy.folder, 'backup'));
  await restore(copy);

  await checkData(copy, visitor, account, data);
  check('a file in uploads is still there', 'kept', await copy.sh(`cat ${MARK}`));
  const folders = 'secrets data uploads attached_assets/uploads';
  check('every file belongs to the app', '', await copy.sh(`find ${folders} ! -user node`));
  check(
    'only the app can read secrets.json',
    '600 node',
    await copy.sh("stat -c '%a %U' secrets/secrets.json"),
  );
  await scan(visitor);
}
