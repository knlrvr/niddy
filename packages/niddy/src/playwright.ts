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
//             plus dedicated workers, service workers and out-of-process iframes; snapshots at each
//             navigation, before window.close() and page.close(), and at the end of the test.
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

/**
 * Function-level counts. `detailed` (per-block) coverage adds several points of overhead and only
 * tells apart code inside a function that ran, such as a small module the minifier inlined into a
 * branch that wasn't taken. Without it that module counts as run: an extra test, never a missed one.
 * `callCount` must stay on: without it V8 reports each function once, and a branch first taken
 * after a mid-test snapshot is lost.
 */
const preciseCoverage = { callCount: true, detailed: false };

type Mode = 'snapshot' | 'naive' | 'off';
/** Snapshot reasons taken just before a page closes: the page or its frames may close after them. */
const closingReasons = new Set(['window.close', 'page.close']);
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
  // An out-of-process iframe (a cross-site frame under site isolation) is a V8 isolate of its own,
  // and the page's coverage never includes it. It's attached paused, so precise coverage starts
  // before any of its scripts run. Keyed by session ID, with the reason of the last snapshot that
  // read it.
  private frames = new Map<string, { url: string; lastRead?: string }>();
  private holdingNavigations?: Promise<void>;
  private attaching = new Set<Promise<void>>();
  private nextId = 1;
  private pending = new Map<number, (value: { result?: unknown; error?: unknown }) => void>();
  private page: Page;

  constructor(page: Page) {
    this.page = page;
    page.on('close', () => {
      // A page that closes without a final snapshot loses whatever ran since the last one.
      if (!closingReasons.has(this.lastReason)) this.closedWithoutSnapshot = true;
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
        } else if (e.targetInfo.type === 'iframe') {
          const enabled = await this.toTarget(e.sessionId, 'Profiler.enable');
          const started = enabled.error
            ? enabled
            : await this.toTarget(e.sessionId, 'Profiler.startPreciseCoverage', preciseCoverage);
          if (started.error) {
            this.closedWithoutSnapshot = true;
            this.errors.push(`iframe ${e.targetInfo.url} coverage: ${String(started.error)}`);
          } else {
            this.frames.set(e.sessionId, { url: e.targetInfo.url });
            await this.holdNavigations().catch((err) => this.errors.push(`holding navigations: ${(err as Error).message}`));
          }
        }
        // Every auto-attached target is paused until resumed, worker or not.
        if (e.waitingForDebugger) await this.toTarget(e.sessionId, 'Runtime.runIfWaitingForDebugger');
      })();
      this.attaching.add(attach);
      void attach.finally(() => this.attaching.delete(attach));
    });
    session.on('Target.detachedFromTarget', (e) => {
      this.workers.delete(e.sessionId);
      const frame = this.frames.get(e.sessionId);
      if (!frame) return;
      this.frames.delete(e.sessionId);
      // A frame that goes away as its page navigates or closes was read just before, like the page.
      // Any other way (removed by script, or navigated to another site, which swaps its process)
      // loses whatever ran since the last read, so the recording is flagged.
      const leaving = frame.lastRead?.startsWith('navigation-start') || closingReasons.has(frame.lastRead ?? '');
      if (!leaving) {
        this.closedWithoutSnapshot = true;
        this.errors.push(`${frame.url ? `iframe ${frame.url}` : 'an out-of-process iframe'} closed before its last coverage was read`);
      }
    });
    // Sent together: a session runs its commands in order, so this only saves the round trips.
    await Promise.all([
      session.send('Profiler.enable'),
      session.send('Profiler.startPreciseCoverage', preciseCoverage),
      session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false }),
    ]);
  }

  async snapshot(reason: string) {
    if (!this.session || this.page.isClosed()) return;
    await Promise.all(this.attaching);
    // Frames go first, all at once: at a navigation they are torn down as soon as the new
    // document commits, and the page's own coverage survives that.
    const frames = Promise.all([...this.frames].map(([frameSession, frame]) => this.readFrame(frameSession, frame, reason)));
    try {
      // takePreciseCoverage returns counts since the previous call and resets them, so snapshots
      // are deltas; the mapper unions them.
      const { result } = await this.session.send('Profiler.takePreciseCoverage');
      this.snapshots.push({ reason, scripts: result as ScriptCoverage[] });
      this.lastReason = reason;
    } catch (e) {
      this.errors.push(`${reason}: ${(e as Error).message}`);
    }
    await frames;
    for (const workerSession of this.workers) {
      const reply = await this.toTarget(workerSession, 'Profiler.getBestEffortCoverage');
      const result = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
      if (result) this.snapshots.push({ reason: `${reason} (worker)`, scripts: result });
      else this.errors.push(`worker snapshot at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`);
    }
  }

  // A page's navigation tears its out-of-process iframes down as soon as the new document commits,
  // well before Playwright's request event could get a snapshot in. So once a page has one, each
  // main-frame document request is held, in the browser, until the frames have been read. Only the
  // frames: the page itself answers nothing while its navigation is held, and its coverage
  // survives the navigation anyway (RenderDocument off).
  private holdNavigations() {
    this.holdingNavigations ??= (async () => {
      const session = this.session!;
      const { frameTree } = await session.send('Page.getFrameTree');
      const mainFrameId = frameTree.frame.id;
      session.on('Fetch.requestPaused', (e) => {
        void (async () => {
          if (e.frameId === mainFrameId) {
            const reason = `navigation-start ${e.request.url}`;
            await Promise.all([...this.frames].map(([frameSession, frame]) => this.readFrame(frameSession, frame, reason)));
          }
          await session.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
        })();
      });
      await session.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] });
    })();
    return this.holdingNavigations;
  }

  private async readFrame(frameSession: string, frame: { url: string; lastRead?: string }, reason: string) {
    const reply = await this.toTarget(frameSession, 'Profiler.takePreciseCoverage');
    const result = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
    if (result) {
      // The frame attaches before its document loads, so its URL is only known from its scripts.
      frame.url ||= result.find((script) => script.url)?.url ?? '';
      this.snapshots.push({ reason: `${reason} (iframe ${frame.url})`, scripts: result });
      frame.lastRead = reason;
    } else if (this.frames.has(frameSession)) {
      // A frame that detached mid-read is flagged by the detach handler instead.
      this.closedWithoutSnapshot = true;
      this.errors.push(`iframe ${frame.url} snapshot at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`);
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
      // A page the test closes itself (popup.close(), page.close()) is read first. The page is
      // Playwright's own client object, so wrapping its close covers every caller.
      if (mode === 'snapshot') {
        const close = page.close.bind(page);
        page.close = async (options) => {
          const pending = recorders.get(page);
          if (pending && !page.isClosed()) await (await pending).snapshot('page.close');
          return close(options);
        };
      }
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

  // None of these depend on each other, and the test body waits for all of them.
  const ready: Promise<unknown>[] = [];
  if (mode === 'snapshot') {
    const serviceWorkers = new ServiceWorkerRecorder(context, firstPage);
    contextRecorders.push(serviceWorkers);
    ready.push(serviceWorkers.start().catch((e) => {
      serviceWorkers.closedWithoutSnapshot = true;
      serviceWorkers.errors.push(`service workers: ${(e as Error).message}`);
    }));

    // Pages that close themselves get one last snapshot first.
    ready.push(context.exposeBinding('__niddySnapshot', async ({ page }) => {
      const rec = await recorders.get(page);
      await rec?.snapshot('window.close');
    }));
    ready.push(context.addInitScript(() => {
      const originalClose = window.close.bind(window);
      window.close = () => {
        const snap = (window as unknown as { __niddySnapshot?: () => Promise<void> }).__niddySnapshot;
        if (snap) void snap().finally(originalClose);
        else originalClose();
      };
    }));
  }

  context.on('page', (page) => {
    if (ensureRecorder(page)) watchNavigations(page);
  });
  // The test's own page exists before the test body runs, so start recording it here.
  const first = ensureRecorder(firstPage);
  if (first) {
    watchNavigations(firstPage);
    ready.push(first);
  }
  await Promise.all(ready);
  return { recorders, contextRecorders };
}

/** niddy's test options. Pass to defineConfig<NiddyOptions>() to set them in `use` with types. */
export type NiddyOptions = {
  /** Directory holding the built app and its source maps, relative to the working directory. */
  niddyDistDir: string;
  /** URL path the dist directory is served at: '/' for Vite, '/_next/' for Next.js (with '.next'). */
  niddyPublicPath: string;
  /** Where recordings are written, relative to the working directory. */
  niddyOutDir: string;
  /** Only source files under this repo-relative prefix are recorded. */
  niddySourcePrefix: string;
};

type NiddyWorkerFixtures = {
  /** IDs of the tests that have started in this worker process, oldest first. */
  niddyTestsInWorker: string[];
  /** This worker's coverage mappers, by the options they were made with. */
  niddyMappers: Map<string, CoverageMapper>;
};

export const test = base.extend<NiddyOptions & { niddyCoverage: void }, NiddyWorkerFixtures>({
  niddyDistDir: ['dist', { option: true }],
  niddyPublicPath: ['/', { option: true }],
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
  // Reading source maps is slow, so a worker's tests share their mapper.
  niddyMappers: [
    async ({}, use) => {
      await use(new Map());
    },
    { scope: 'worker' },
  ],
  niddyCoverage: [
    async ({ context, page, niddyDistDir, niddyPublicPath, niddyOutDir, niddySourcePrefix, niddyTestsInWorker, niddyMappers }, use, testInfo) => {
      const earlierTestsInWorker = [...niddyTestsInWorker];
      niddyTestsInWorker.push(testInfo.testId);
      if (mode === 'off') return use();
      const root = process.cwd();
      const { recorders, contextRecorders } = await installRecording(context, page);
      await use();

      // Tests in one worker can set different options, so there's a mapper for each set of them.
      const mapperKey = JSON.stringify([root, niddyDistDir, niddySourcePrefix, niddyPublicPath]);
      let mapper = niddyMappers.get(mapperKey);
      if (!mapper) {
        mapper = new CoverageMapper(path.resolve(root, niddyDistDir), root, niddySourcePrefix, niddyPublicPath);
        niddyMappers.set(mapperKey, mapper);
      }
      const sets = mapper.newFileSets();
      const errors: string[] = [];
      let snapshotCount = 0;
      let incomplete = false;

      const all = [...(await Promise.all(recorders.values())), ...contextRecorders];
      await Promise.all(all.map((rec) => rec.finish()));
      for (const rec of all) {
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
