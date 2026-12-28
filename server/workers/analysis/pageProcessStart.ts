/**
 * How `/bin/sh` starts the page process (pageProcess.ts): with no core file, and
 * as the first one that Linux ends when the computer has too little memory. A
 * system that refuses the second setting starts the process without it. The
 * program and its arguments come after this line.
 *
 * No imports here: scripts/stack-tools.mjs reads this file with Node alone.
 */
export const START_LINE =
  'ulimit -c 0; { echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; exec "$0" "$@"';
