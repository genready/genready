/**
 * Turns for other work while a long check runs. The state is one for the
 * process: checks for several sites at the same time share the event loop, so
 * they also share its turns.
 */

/** The longest that checks run before other work gets a turn. */
const MAX_TURN_MS = 50;

let turnStartedAt = Date.now();
/** Checks that wait, first come first served. One goes on in each turn. */
const waiting: Array<() => void> = [];

function nextTurn(): void {
  turnStartedAt = Date.now();
  waiting.shift()?.();
  if (waiting.length > 0) setImmediate(nextTurn);
}

function turnIsOver(): boolean {
  const age = Date.now() - turnStartedAt;
  // Below zero: the clock of the host was set back.
  return age >= MAX_TURN_MS || age < 0;
}

/** Call it before each short piece of work. It waits only when a turn for other work is due. */
export async function giveTurnWhenDue(): Promise<void> {
  // Work that did not have to wait can use up the new turn first, so look again.
  while (turnIsOver()) {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (waiting.length === 1) setImmediate(nextTurn);
    });
  }
}
