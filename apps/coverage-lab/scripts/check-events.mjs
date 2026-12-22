// Checks the event recording suite (tests/events) against what the account page did
// (src/events.ts). Fails unless:
//   - the test with events on has an events file its record points to, holding its actions,
//     navigations, requests and responses, console message and page error;
//   - only allowlisted headers were kept, the named body was kept and redacted, fetch bodies hashed;
//   - cookies and storage are named with the right start, end and changed flags;
//   - the events file has the browser's time zone, locale and offset, and the record the environment;
//   - none of the planted secrets, nor the email address, the host name or the user name, appears
//     anywhere in the run's files;
//   - the test with events off has no events file;
//   - normalized, the recording's events have the keys Explain lines runs up by, and the
//     test.step around the checkout opens a window with the click in the next;
//   - no file holds source code.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitWindows } from '../../../packages/niddy/src/flake/align.ts';
import { normalizeEvents } from '../../../packages/niddy/src/flake/normalize.ts';
import { scanForSource } from '../../../packages/niddy/src/privacy.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const runDir = path.join(root, '.niddy', 'runs', 'events');
const problems = [];
const check = (ok, what) => ok || problems.push(what);

const records = fs.readdirSync(runDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
const on = records.find((r) => r.test.title === 'records the account page');
const off = records.find((r) => r.test.title === 'records no events by default');
check(on && off && records.length === 2, `expected the suite's two records, found ${records.length}`);

check(off?.events === null, 'the test with events off points to an events file');
const eventFiles = fs.existsSync(path.join(runDir, 'events')) ? fs.readdirSync(path.join(runDir, 'events')) : [];
check(eventFiles.length === 1, `expected one events file, found ${eventFiles.length}`);

const file = on?.events && JSON.parse(fs.readFileSync(path.join(runDir, on.events.file), 'utf8'));
if (!file) problems.push('the test with events on has no events file');
else {
  check(file.policy.id === on.events.policy, "the record's policy ID isn't the file's");
  check(file.testId === on.test.id, "the events file names another test");
  const events = file.events;
  check(JSON.stringify(file.env) === JSON.stringify({ browserTimeZone: 'Asia/Dhaka', browserLocale: 'fr-CA', browserUtcOffsetMinutes: 360 }), `the browser environment was kept as ${JSON.stringify(file.env)}`);
  const env = on.env ?? {};
  check(typeof env.os === 'string' && env.node === process.version && env.cpus > 0 && env.memoryGb >= 0 && env.workers === 1 && typeof env.timeZone === 'string', `the record's environment is ${JSON.stringify(env)}`);
  const of = (kind) => events.filter((e) => e.kind === kind);

  check(of('navigation').some((e) => e.url === 'http://localhost:4173/events.html'), 'no navigation to /events.html');
  check(of('load').some((e) => e.event === 'load'), 'no load event');

  const session = of('request').find((e) => e.url.includes('/api/session.json'));
  check(session?.url === 'http://localhost:4173/api/session.json?token', `session request URL kept as ${session?.url}`);
  check(session && JSON.stringify(session.headers) === JSON.stringify({ 'x-lab-run': 'events' }), `session request headers kept as ${JSON.stringify(session?.headers)}`);
  const sessionResponse = of('response').find((e) => e.id === session?.id);
  check(sessionResponse?.status === 200, 'no 200 response to the session request');
  check(/^[0-9a-f]{16}$/.test(sessionResponse?.bodyHash ?? ''), 'the session response body was not hashed');
  check(sessionResponse && sessionResponse.body === undefined, 'the session response body was kept, though no setting names it');
  check(typeof sessionResponse?.durationMs === 'number', 'the session response has no duration');
  check(sessionResponse?.headers['content-type']?.startsWith('application/json'), 'the allowlisted content-type header is missing');

  const click = of('action').find((e) => e.type === 'click' && e.target.testId === 'checkout');
  check(click?.target.text === 'Check out', `the checkout click's target is ${JSON.stringify(click?.target)}`);
  const flags = of('request').find((e) => e.url.endsWith('/api/flags.json'));
  check(click && flags && flags.t >= click.t, 'the flags request is not after the checkout click');
  const flagsResponse = of('response').find((e) => e.id === flags?.id);
  check(flagsResponse?.body?.trim() === '{ "checkout": "v2", "owner": "<email>" }', `the named flags body was kept as ${JSON.stringify(flagsResponse?.body)}`);

  check(of('action').some((e) => e.type === 'input' && e.target.type === 'password'), 'no input action on the password field');
  check(of('action').some((e) => e.type === 'keydown' && e.key === 'Enter'), 'no Enter keydown');
  check(!of('action').some((e) => e.type === 'keydown' && e.key !== 'Enter'), 'a typed character was kept as a keydown');

  check(of('console').some((e) => e.text === 'signed in as Jane <<email>>'), `console kept as ${JSON.stringify(of('console').map((e) => e.text))}`);
  check(of('pageerror').some((e) => e.message === 'payment failed for <email>'), `page error kept as ${JSON.stringify(of('pageerror').map((e) => e.message))}`);

  const cookie = (name) => file.state.cookies.find((c) => c.name === name);
  check(JSON.stringify(cookie('returning')) === JSON.stringify({ name: 'returning', domain: 'localhost', path: '/', start: true, end: true, changed: false }), `returning cookie: ${JSON.stringify(cookie('returning'))}`);
  check(cookie('lab_session')?.start === false && cookie('lab_session')?.end === true, `lab_session cookie: ${JSON.stringify(cookie('lab_session'))}`);
  const key = (area, name) => file.state.storage.find((s) => s.area === area && s.key === name);
  check(key('local', 'lab-prefs')?.start === true && key('local', 'lab-prefs')?.changed === true, `lab-prefs: ${JSON.stringify(key('local', 'lab-prefs'))}`);
  check(key('local', 'lab-seen')?.start === false && key('local', 'lab-seen')?.end === true, `lab-seen: ${JSON.stringify(key('local', 'lab-seen'))}`);
  check(key('session', 'lab-tab')?.end === true, `lab-tab: ${JSON.stringify(key('session', 'lab-tab'))}`);
  check(file.errors.length === 0, `recording errors: ${file.errors.join(' | ')}`);

  const steps = of('step').map((e) => `${e.phase} ${e.title}`);
  check(JSON.stringify(steps) === JSON.stringify(['begin check out', 'end check out']), `test.step events: ${JSON.stringify(steps)}`);
  const normal = normalizeEvents(file).events;
  const keys = normal.map((e) => e.key);
  const openers = splitWindows(normal).map((w) => w.opener);
  const stepAt = openers.indexOf('step "check out"');
  check(stepAt > 0 && openers[stepAt + 1] === 'click button "Check out" [testid=checkout]', `windows open at ${JSON.stringify(openers)}`);
  for (const key of [
    'navigate http://localhost:4173/events.html',
    'request GET http://localhost:4173/api/session.json?token',
    'response GET http://localhost:4173/api/session.json?token',
    'click button "Check out" [testid=checkout]',
    'keydown Enter input #password [type=password]',
    'response GET http://localhost:4173/api/flags.json',
    'console.log signed in as Jane <<email>>',
    'page error Error: payment failed for <email>',
  ]) {
    check(keys.includes(key), `normalized, no event has the key "${key}"`);
  }
}

// Every file of the run, records included.
// The host and user names, when long enough not to be a word the files hold anyway (CI's user is `runner`).
const machine = [os.hostname(), os.userInfo().username].filter((name) => name.length >= 8);
const secrets = [...machine, 'cookie-secret-123', 'storage-secret-321', 'session-secret-654', 'query-secret-456', 'header-secret-789', 'typed-secret-000', 'preset-secret-111', 'compact', 'roomy', 'jane@example.com', 'ops@example.com'];
const files = [...fs.readdirSync(runDir).filter((f) => f.endsWith('.json')), ...eventFiles.map((f) => `events/${f}`)];
for (const f of files) {
  const text = fs.readFileSync(path.join(runDir, f), 'utf8');
  for (const secret of secrets) check(!text.includes(secret), `${f} holds "${secret}"`);
}

const scan = scanForSource(root, [runDir], []);
check(scan.leaks.length === 0, `source code found: ${scan.leaks.join(' | ')}`);

if (problems.length) {
  console.error(`Event recording check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`Event recording check passed: ${on.events ? JSON.parse(fs.readFileSync(path.join(runDir, on.events.file), 'utf8')).events.length : 0} events, no planted secret in ${files.length} files.`);
