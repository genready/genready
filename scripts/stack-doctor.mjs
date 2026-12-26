/** The setup check `doctor` of a real copy, for scripts/stack-test.mjs. */
import { check, start } from './stack-steps.mjs';
import { doctorStates } from './stack-tools.mjs';

const PARTS = ['Database', 'Tables', 'Secrets', 'Text extractor', 'Browser'];
const ALL_GOOD = Object.fromEntries(PARTS.map((name) => [name, 'OK']));

/** The two commands of the guide: in the app that runs, or in a container of its own. */
const RUNS = ['exec', 'app'];
const DOES_NOT_START = ['run', '--rm', 'app'];

async function doctor(copy, how = RUNS) {
  const { code, out, text } = await copy.compose(...how, 'node', 'dist/cli.js', 'doctor');
  const states = doctorStates(out);
  const parts = Object.fromEntries(PARTS.map((name) => [name, states[name] ?? 'no line']));
  return { code, text, states, parts };
}

/** `doctor` asks the services that have a key, so never call it while the network is recorded. */
export async function checkDoctor(copy) {
  const good = await doctor(copy);
  const right = check(
    'doctor finds that a new copy has everything',
    { code: 0, parts: ALL_GOOD },
    { code: good.code, parts: good.parts },
  );
  if (!right) console.log(good.text);

  await copy.must('stop', 'extractor');
  const without = await doctor(copy);
  check(
    'without the extractor, doctor says so and ends with 1',
    { code: 1, parts: { ...ALL_GOOD, 'Text extractor': 'wrong' } },
    { code: without.code, parts: without.parts },
  );
  await start(copy, 'the start command brings the extractor back');
}

/** `secrets` are values of the .env file. One of them is a key of Groq that Groq does not know. */
export async function checkDoctorHidesValues(copy, secrets) {
  const { text, states, parts } = await doctor(copy);
  check('doctor works with a .env file', ALL_GOOD, parts);
  // "not checked" when Groq does not answer.
  check('doctor names the wrong key', /^(wrong|not checked)$/, states.Groq);
  check(
    'doctor shows no value of .env',
    false,
    secrets.some((value) => text.includes(value)),
  );
}

export async function checkDoctorWithoutStart(copy) {
  const { code, text, parts } = await doctor(copy, DOES_NOT_START);
  const right = check(
    'doctor answers when the app cannot start, and names the wrong line',
    { code: 1, parts: ALL_GOOD, named: true },
    { code, parts, named: /wrong +TRUST_PROXY/.test(text) },
  );
  if (!right) console.log(text);
}
