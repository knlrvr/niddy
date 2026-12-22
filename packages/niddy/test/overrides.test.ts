// Unit tests for asking for the whole suite by hand: the marker, the label, and where the pull
// request's title and labels come from.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { overrides, parseLabels, pullRequestFromEnv } from '../src/overrides.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const none = { title: null, labels: [], number: null };

describe('overrides', () => {
  test('[run-all] in a commit message, in any case, names the commit', () => {
    const commits = [
      { sha: 'a'.repeat(40), message: 'fix the cart total' },
      { sha: 'b'.repeat(40), message: 'bump the build\n\n[Run-All] to be safe' },
    ];
    assert.deepEqual(overrides(commits, none), [{ rule: 'override', reason: 'Commit bbbbbbbbbbbb has [run-all] in its message' }]);
  });

  test('[run-all] in the title, and the label, each give a reason', () => {
    assert.deepEqual(overrides([], { title: 'Upgrade Next [run-all]', labels: ['deps', ' Niddy: Run-All '] }), [
      { rule: 'override', reason: 'The pull request\'s title has [run-all]: "Upgrade Next [run-all]"' },
      { rule: 'override', reason: 'The pull request has the "niddy: run-all" label' },
    ]);
  });

  test('nothing else asks: other brackets, other labels, a run-all with no brackets', () => {
    assert.deepEqual(overrides([{ sha: 'c'.repeat(40), message: 'run-all the things [skip ci]' }], { title: 'run all of it', labels: ['run-all', 'niddy'] }), []);
  });
});

describe('parseLabels', () => {
  test('reads a JSON array of names or of label objects, or a comma or newline list', () => {
    assert.deepEqual(parseLabels('["deps", "niddy: run-all"]'), ['deps', 'niddy: run-all']);
    assert.deepEqual(parseLabels('[{"name":"niddy: run-all"}]'), ['niddy: run-all']);
    assert.deepEqual(parseLabels('deps, niddy: run-all\nui'), ['deps', 'niddy: run-all', 'ui']);
    assert.deepEqual(parseLabels('  '), []);
  });
});

describe('pullRequestFromEnv', () => {
  const event = (body: unknown) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-event-'));
    dirs.push(dir);
    const file = path.join(dir, 'event.json');
    fs.writeFileSync(file, JSON.stringify(body));
    return file;
  };

  test('reads the title and labels from the NIDDY_ variables', () => {
    assert.deepEqual(pullRequestFromEnv({ NIDDY_PR_TITLE: 'A title', NIDDY_PR_LABELS: 'a,b', NIDDY_PR_NUMBER: '42' }), { title: 'A title', labels: ['a', 'b'], number: 42 });
    assert.equal(pullRequestFromEnv({ NIDDY_PR_NUMBER: 'abc' }).number, null);
    assert.deepEqual(pullRequestFromEnv({}), none);
  });

  test("reads GitHub's pull request event when they aren't set, and the variables win when they are", () => {
    const file = event({ pull_request: { number: 7, title: 'From GitHub', labels: [{ name: 'niddy: run-all' }] } });
    assert.deepEqual(pullRequestFromEnv({ GITHUB_EVENT_PATH: file }), { title: 'From GitHub', labels: ['niddy: run-all'], number: 7 });
    assert.deepEqual(pullRequestFromEnv({ GITHUB_EVENT_PATH: file, NIDDY_PR_TITLE: 'Mine', NIDDY_PR_LABELS: '', NIDDY_PR_NUMBER: '9' }), { title: 'Mine', labels: [], number: 9 });
  });

  test('a push event, or an event file that is missing, gives nothing', () => {
    assert.deepEqual(pullRequestFromEnv({ GITHUB_EVENT_PATH: event({ ref: 'refs/heads/main' }) }), none);
    assert.deepEqual(pullRequestFromEnv({ GITHUB_EVENT_PATH: '/nonexistent/event.json' }), none);
  });
});
