// A Playwright reporter for the explain check: one JSON line per attempt, appended to the file
// $NIDDY_ATTEMPTS_FILE names, with its worker slot, status, duration and the first line of its
// error. niddy's records don't keep error messages, and the check needs them to say why a flake's
// runs failed, such as a timeout on a busy CI runner rather than the planted bug.

import fs from 'node:fs';

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

export default class AttemptsReporter {
  onTestEnd(test, result) {
    const file = process.env.NIDDY_ATTEMPTS_FILE;
    if (!file) return;
    const message = (result.error?.message ?? '').replace(ANSI, '');
    const error = message.split('\n').find((line) => line.trim())?.trim().slice(0, 200) ?? null;
    const line = { title: test.title, status: result.status, parallelIndex: result.parallelIndex, workerIndex: result.workerIndex, durationMs: result.duration, error };
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
  }

  printsToStdio() {
    return false;
  }
}
