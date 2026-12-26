/**
 * Turns for other work while a long check runs. The state is one for the
 * process: checks for several sites at the same time share the event loop, so
 * they also share its turns.
 *
 * Use it directly before each short piece of work, in a loop, because another
 * check can use up the new turn first:
 *
 *     while (turnIsOver()) await nextTurn();
 */

/** The longest that checks run before other work gets a turn. */
const MAX_TURN_MS = 50;

let turnStartedAt = Date.now();
/** Checks that wait, first come first served. One goes on in each turn. */
const waiting: Array<() => void> = [];

function startTurn(): void {
  turnStartedAt = Date.now();
  waiting.shift()?.();
  if (waiting.length > 0) setImmediate(startTurn);
}

export function turnIsOver(): boolean {
  const age = Date.now() - turnStartedAt;
  // Below zero: the clock of the host was set back.
  return age >= MAX_TURN_MS || age < 0;
}

/** Lets other work run when the turn is over. For use between the steps of one long check. */
export async function giveTurn(): Promise<void> {
  while (turnIsOver()) await nextTurn();
}

/** Waits until other work had a turn. */
export function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    if (waiting.length === 1) setImmediate(startTurn);
  });
}
