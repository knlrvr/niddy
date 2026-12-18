// niddy/playwright: a drop-in replacement for @playwright/test's `test` that records which
// source files each test runs.
//
//   import { test, expect } from 'niddy/playwright';
//
// Teams with their own fixtures combine it with Playwright's mergeTests():
//
//   import { mergeTests } from '@playwright/test';
//   import { test as niddy } from 'niddy/playwright';
//   export const test = mergeTests(myFixtures, niddy);
//
// Recording modes (NIDDY_MODE):
//   snapshot  (default) raw CDP precise coverage on every page in the context, popups included,
//             plus dedicated workers and service workers; snapshots at each navigation, before
//             window.close(), and at the end of the test.
//   naive     page.coverage on the first page, read once at the end. Kept as a baseline.
//   off       records nothing, for measuring overhead.
//
// Chrome must run with niddyChromiumArgs (RenderDocument off), or coverage from earlier pages is
// lost on full-page navigation. The config's globalSetup should include niddyGlobalSetup, which
// clears an earlier run's records before each run.
//
// Output: one JSON file per test attempt in <niddyOutDir>/runs/<run>/, read by `npx niddy map`.
// Retries, repeats and other projects each get their own file; see attempt.ts.

import { test as base, expect, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECORD_SCHEMA, describeAttempt, describeTest, recordFileName } from './attempt.ts';
import { runNameFromEnv } from './global-setup.ts';
import { CoverageMapper, type ScriptCoverage } from './map-coverage.ts';
import { ServiceWorkerRecorder } from './service-workers.ts';

/** Launch arguments niddy needs. Chrome's RenderDocument discards a page's coverage on navigation. */
export const niddyChromiumArgs = ['--disable-features=RenderDocument'];

/**
 * Path to niddy's global setup, for playwright.config's `globalSetup`. It clears the records an
 * earlier run left, so each run's folder holds only its own attempts. Its extension follows this
 * file's, so the path stays right once the package is built to JavaScript.
 */
export const niddyGlobalSetup = fileURLToPath(
  new URL(`./global-setup${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url),
);

type Mode = 'snapshot' | 'naive' | 'off';
const mode = (process.env.NIDDY_MODE ?? 'snapshot') as Mode;
const runName = runNameFromEnv();

interface Recorder {
  start(): Promise<void>;
  snapshot(reason: string): Promise<void>;
  finish(): Promise<void>;
  readonly snapshots: { reason: string; scripts: ScriptCoverage[] }[];
  readonly errors: string[];
  closedWithoutSnapshot: boolean;
}

class SnapshotRecorder implements Recorder {
  snapshots: { reason: string; scripts: ScriptCoverage[] }[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private session?: CDPSession;
  private lastReason = '';
  // Dedicated workers run in their own V8 isolate. They're reached through the page session with
  // Target.setAutoAttach + sendMessageToTarget, and read with best-effort coverage because
  // Playwright resumes a new worker before precise coverage could be started in it.
  private workers = new Set<string>();
  private attaching = new Set<Promise<void>>();
  private nextId = 1;
  private pending = new Map<number, (value: { result?: unknown; error?: unknown }) => void>();
  private page: Page;

  constructor(page: Page) {
    this.page = page;
    page.on('close', () => {
      // A page that closes without a final snapshot loses whatever ran since the last one.
      if (this.lastReason !== 'window.close') this.closedWithoutSnapshot = true;
    });
  }

  private toTarget(sessionId: string, method: string, params: object = {}) {
    return new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
      const id = this.nextId++;
      this.pending.set(id, resolve);
      this.session!.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method, params }),
      }).catch((e) => resolve({ error: (e as Error).message }));
      setTimeout(() => {
        if (this.pending.delete(id)) resolve({ error: `${method} timed out` });
      }, 5000);
    });
  }

  async start() {
    const session = (this.session = await this.page.context().newCDPSession(this.page));
    session.on('Target.receivedMessageFromTarget', (e) => {
      const msg = JSON.parse(e.message) as { id?: number; result?: unknown; error?: unknown };
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!(msg);
        this.pending.delete(msg.id);
      }
    });
    session.on('Target.attachedToTarget', (e) => {
      const attach = (async () => {
        if (e.targetInfo.type === 'worker') {
          const enabled = await this.toTarget(e.sessionId, 'Profiler.enable');
          if (enabled.error) this.errors.push(`worker coverage: ${String(enabled.error)}`);
          else this.workers.add(e.sessionId);
        }
        // Every auto-attached target is paused until resumed, worker or not.
        if (e.waitingForDebugger) await this.toTarget(e.sessionId, 'Runtime.runIfWaitingForDebugger');
      })();
      this.attaching.add(attach);
      void attach.finally(() => this.attaching.delete(attach));
    });
    session.on('Target.detachedFromTarget', (e) => this.workers.delete(e.sessionId));
    await session.send('Profiler.enable');
    await session.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    await session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
  }

  async snapshot(reason: string) {
    if (!this.session || this.page.isClosed()) return;
    await Promise.all(this.attaching);
    try {
      // takePreciseCoverage returns counts since the previous call and resets them, so snapshots
      // are deltas; the mapper unions them.
      const { result } = await this.session.send('Profiler.takePreciseCoverage');
      this.snapshots.push({ reason, scripts: result as ScriptCoverage[] });
      this.lastReason = reason;
    } catch (e) {
      this.errors.push(`${reason}: ${(e as Error).message}`);
    }
    for (const workerSession of this.workers) {
      const reply = await this.toTarget(workerSession, 'Profiler.getBestEffortCoverage');
      const result = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
      if (result) this.snapshots.push({ reason: `${reason} (worker)`, scripts: result });
      else this.errors.push(`worker snapshot at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`);
    }
  }

  async finish() {
    await this.snapshot('test-end');
  }
}

class NaiveRecorder implements Recorder {
  snapshots: { reason: string; scripts: ScriptCoverage[] }[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async start() {
    await this.page.coverage.startJSCoverage({ resetOnNavigation: false });
  }

  async snapshot() {
    // The naive approach never snapshots mid-test.
  }

  async finish() {
    if (this.page.isClosed()) {
      this.closedWithoutSnapshot = true;
      return;
    }
    try {
      const entries = await this.page.coverage.stopJSCoverage();
      this.snapshots.push({ reason: 'test-end', scripts: entries as ScriptCoverage[] });
    } catch (e) {
      this.errors.push(`test-end: ${(e as Error).message}`);
    }
  }
}

async function installRecording(context: BrowserContext, firstPage: Page) {
  const recorders = new Map<Page, Promise<Recorder>>();
  // Service workers belong to the context, not to a page, so they get one recorder of their own.
  const contextRecorders: Recorder[] = [];
  let pagesSeen = 0;

  const ensureRecorder = (page: Page): Promise<Recorder> | undefined => {
    if (!recorders.has(page)) {
      pagesSeen++;
      // Naive mode only ever records the first page, like page.coverage in a plain fixture.
      if (mode === 'naive' && pagesSeen > 1) return undefined;
      const rec: Recorder = mode === 'naive' ? new NaiveRecorder(page) : new SnapshotRecorder(page);
      // Same-origin pages (a popup, for example) can share a V8 isolate with the page that opened
      // them, and starting coverage again resets that isolate's counters. Flush open recorders first.
      const others = [...recorders.values()];
      const flushed = Promise.all(others.map((p) => p.then((r) => r.snapshot('before-new-page'))));
      recorders.set(
        page,
        flushed
          .then(() => rec.start())
          .then(
            () => rec,
            (e) => {
              rec.errors.push(`start: ${(e as Error).message}`);
              return rec;
            },
          ),
      );
    }
    return recorders.get(page);
  };

  // Each navigation request is an attempt to read the outgoing document's coverage before it's
  // replaced. Holding the navigation instead (page.route) deadlocks, so this is best-effort; with
  // RenderDocument off the earlier document's coverage survives anyway.
  const watchNavigations = (page: Page) => {
    page.on('request', (request) => {
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
      void recorders.get(page)?.then((rec) => rec.snapshot(`navigation-start ${request.url()}`));
    });
  };

  if (mode === 'snapshot') {
    const serviceWorkers = new ServiceWorkerRecorder(context, firstPage);
    await serviceWorkers.start().catch((e) => {
      serviceWorkers.closedWithoutSnapshot = true;
      serviceWorkers.errors.push(`service workers: ${(e as Error).message}`);
    });
    contextRecorders.push(serviceWorkers);

    // Pages that close themselves get one last snapshot first.
    await context.exposeBinding('__niddySnapshot', async ({ page }) => {
      const rec = await recorders.get(page);
      await rec?.snapshot('window.close');
    });
    await context.addInitScript(() => {
      const originalClose = window.close.bind(window);
      window.close = () => {
        const snap = (window as unknown as { __niddySnapshot?: () => Promise<void> }).__niddySnapshot;
        if (snap) void snap().finally(originalClose);
        else originalClose();
      };
    });
  }

  context.on('page', (page) => {
    if (ensureRecorder(page)) watchNavigations(page);
  });
  return { recorders, contextRecorders, ensureRecorder, watchNavigations };
}

type NiddyOptions = {
  /** Directory holding the built app and its source maps, relative to the working directory. */
  niddyDistDir: string;
  /** Where recordings are written, relative to the working directory. */
  niddyOutDir: string;
  /** Only source files under this repo-relative prefix are recorded. */
  niddySourcePrefix: string;
};

type NiddyWorkerFixtures = {
  /** IDs of the tests that have started in this worker process, oldest first. */
  niddyTestsInWorker: string[];
};

export const test = base.extend<NiddyOptions & { niddyCoverage: void }, NiddyWorkerFixtures>({
  niddyDistDir: ['dist', { option: true }],
  niddyOutDir: ['.niddy', { option: true }],
  niddySourcePrefix: ['src/', { option: true }],
  // A worker fixture lives as long as its worker process, so the list starts empty in every new
  // worker, including the one Playwright starts after a failure.
  niddyTestsInWorker: [
    async ({}, use) => {
      await use([]);
    },
    { scope: 'worker' },
  ],
  niddyCoverage: [
    async ({ context, page, niddyDistDir, niddyOutDir, niddySourcePrefix, niddyTestsInWorker }, use, testInfo) => {
      const earlierTestsInWorker = [...niddyTestsInWorker];
      niddyTestsInWorker.push(testInfo.testId);
      if (mode === 'off') return use();
      const root = process.cwd();
      const { recorders, contextRecorders, ensureRecorder, watchNavigations } = await installRecording(context, page);
      // The test's own page exists before the test body runs, so start recording it here.
      const first = ensureRecorder(page);
      if (first) {
        watchNavigations(page);
        await first;
      }
      await use();

      const mapper = new CoverageMapper(path.resolve(root, niddyDistDir), root, niddySourcePrefix);
      const sets = mapper.newFileSets();
      const errors: string[] = [];
      let snapshotCount = 0;
      let incomplete = false;

      for (const pending of [...recorders.values(), ...contextRecorders.map((r) => Promise.resolve(r))]) {
        const rec = await pending;
        await rec.finish();
        for (const snap of rec.snapshots) mapper.addSnapshot(snap.scripts, sets);
        snapshotCount += rec.snapshots.length;
        errors.push(...rec.errors);
        if (rec.closedWithoutSnapshot) incomplete = true;
      }

      const sorted = (s: Set<string>) => [...s].sort();
      const testIdentity = describeTest(testInfo, root);
      const attempt = describeAttempt(testInfo, earlierTestsInWorker);
      const result = {
        schema: RECORD_SCHEMA,
        run: runName,
        mode,
        test: testIdentity,
        attempt,
        pagesRecorded: recorders.size,
        snapshots: snapshotCount,
        incomplete,
        executed: sorted(sets.executed),
        evaluated: sorted(new Set([...sets.evaluated].filter((f) => !sets.executed.has(f)))),
        touched: sorted(new Set([...sets.executed, ...sets.evaluated])),
        unmappedScripts: sorted(sets.unmappedScripts),
        errors,
      };

      const outDir = path.resolve(root, niddyOutDir, 'runs', runName);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, recordFileName(testIdentity, attempt)), JSON.stringify(result, null, 2));
    },
    { auto: true },
  ],
});

export { expect };
