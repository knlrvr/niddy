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
// Output: one JSON file per test attempt in <niddyOutDir>/runs/<run>/, read by `npx niddy map`,
// and gathered into one map per commit by `npx niddy record`.
// Retries, repeats and other projects each get their own file; see attempt.ts.
//
// With the niddyEvents option on, each attempt also gets an event recording in
// <niddyOutDir>/runs/<run>/events/, redacted before it's written; see events.ts.



import { test as base, expect, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECORD_SCHEMA, describeAttempt, describeTest, recordFileName } from './attempt.ts';
import { describeEnvironment } from './environment.ts';
import { runNameFromEnv } from './global-setup.ts';
import { EventRecorder, resolveEventOptions, type NiddyEventOptions } from './events.ts';
import { CoverageMapper, type FileSets, type ScriptCoverage } from './map-coverage.ts';
import type { InlineWorker } from './inline-workers.ts';
import { refuseSourcesContent, withoutUrlSecrets } from './privacy.ts';
import { ServiceWorkerRecorder } from './service-workers.ts';
import { applyStress, stressFromEnv } from './stress.ts';
import { applyIntervention, interventionFromEnv } from './intervene.ts';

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
const closingReasons = new Set(['window.close', 'page.close', 'context.close']);
const mode = (process.env.NIDDY_MODE ?? 'snapshot') as Mode;
const runName = runNameFromEnv();
// Set by `niddy flake repro`: the stress to run under, and event recording on whatever the config says.
const stress = stressFromEnv();
// Set by `niddy flake verify` for its intervention batches only.
const intervention = interventionFromEnv();
const forceEvents = process.env.NIDDY_EVENTS === '1';

/** A dedicated worker whose last coverage niddy couldn't read: the scripts it's known to have run. */
type LostWorker = { scripts: string[]; error: string; inline?: InlineWorker };

/**
 * One coverage read. `workerScripts` lists the scripts of a worker, service workers included, whose
 * coverage is best-effort: after a garbage collection it no longer has code that ran once, as the
 * worker started, so each script's whole bundle counts as loaded. `inline` is set for a worker made
 * from a blob.
 */
type Snapshot = { reason: string; scripts: ScriptCoverage[]; workerScripts?: string[]; inline?: InlineWorker };

interface Recorder {
  start(): Promise<void>;
  snapshot(reason: string): Promise<void>;
  finish(): Promise<void>;
  readonly snapshots: Snapshot[];
  readonly errors: string[];
  closedWithoutSnapshot: boolean;
  readonly lostWorkers?: LostWorker[];
}

/** The longest a navigation is held for a worker's coverage. */
const workerHoldMs = 1000;
type TrackedWorker = { url: string; scripts: Set<string>; lastRead?: string; inline?: InlineWorker };
type ParsedScript = { scriptId: string; url: string; hash: string; sourceMapURL?: string };
/** A worker as an error names it. A blob's URL is random, and a data: URL holds the code itself. */
const workerName = (url: string) => (url.startsWith('http') ? `worker ${url}` : `a worker made from a ${url.startsWith('data:') ? 'data: URL' : 'blob'}`);
const describeError = (error: unknown) => (typeof error === 'string' ? error : JSON.stringify(error).slice(0, 200));

class SnapshotRecorder implements Recorder {
  snapshots: Snapshot[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private session?: CDPSession;
  private lastReason = '';
  // Dedicated workers run in their own V8 isolate. They're reached through the page session with
  // Target.setAutoAttach + sendMessageToTarget, and read with best-effort coverage because
  // Playwright resumes a new worker before precise coverage could be started in it. Keyed by
  // session ID, with the reason of the last snapshot that read it.
  private workers = new Map<string, TrackedWorker>();
  // Workers made from a blob, by session ID, from the moment they attach.
  private inlineWorkers = new Map<string, InlineWorker>();
  // Judged once the source maps are at hand: see countLostWorkers().
  lostWorkers: LostWorker[] = [];
  // An out-of-process iframe (a cross-site frame under site isolation) is a V8 isolate of its own,
  // and the page's coverage never includes it. It's attached paused, so precise coverage starts
  // before any of its scripts run. Keyed by session ID, with the reason of the last snapshot that
  // read it.
  private frames = new Map<string, { url: string; lastRead?: string }>();
  private holdingNavigations?: Promise<void>;
  private attaching = new Set<Promise<void>>();
  private nextId = 1;
  private pending = new Map<number, { sessionId: string; resolve: (value: { result?: unknown; error?: unknown }) => void }>();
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
      this.pending.set(id, { sessionId, resolve });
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
      const msg = JSON.parse(e.message) as { id?: number; result?: unknown; error?: unknown; method?: string; params?: unknown };
      if (msg.method === 'Debugger.scriptParsed') this.scriptParsed(e.sessionId, msg.params as ParsedScript);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!.resolve(msg);
        this.pending.delete(msg.id);
      }
    });
    session.on('Target.attachedToTarget', (e) => {
      const attach = (async () => {
        if (e.targetInfo.type === 'worker') {
          const { url } = e.targetInfo;
          const inline: InlineWorker | undefined = url.startsWith('http') ? undefined : {};
          if (inline) {
            // The debugger's scriptParsed event says where the code came from. It's only on until
            // then, and never stops at a `debugger` statement.
            this.inlineWorkers.set(e.sessionId, inline);
            void this.toTarget(e.sessionId, 'Debugger.enable');
            void this.toTarget(e.sessionId, 'Debugger.setSkipAllPauses', { skip: true });
          }
          const holding = this.holdNavigations().catch((err) => this.errors.push(`holding navigations: ${(err as Error).message}`));
          const enabled = await this.toTarget(e.sessionId, 'Profiler.enable');
          await holding;
          if (enabled.error) this.lostWorkers.push({ scripts: [url], error: `${workerName(url)} coverage: ${describeError(enabled.error)}`, inline });
          else this.workers.set(e.sessionId, { url, scripts: new Set([url]), inline });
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
      const worker = this.workers.get(e.sessionId);
      const frame = this.frames.get(e.sessionId);
      this.workers.delete(e.sessionId);
      this.inlineWorkers.delete(e.sessionId);
      this.frames.delete(e.sessionId);
      // A target that's gone never answers, so don't wait out the timeout for it.
      for (const [id, { sessionId, resolve }] of this.pending) {
        if (sessionId !== e.sessionId) continue;
        this.pending.delete(id);
        resolve({ error: 'closed before it answered' });
      }
      const target = worker ?? frame;
      if (!target) return;
      // A worker or frame that goes away as its page navigates or closes was read just before, like
      // the page. Any other way (a worker terminated, a frame removed by script or navigated to
      // another site, which swaps its process) loses whatever ran since the last read, so the
      // recording is flagged.
      const leaving = target.lastRead?.startsWith('navigation-start') || closingReasons.has(target.lastRead ?? '');
      if (leaving) return;
      if (worker) {
        this.lostWorkers.push({ scripts: [...worker.scripts], error: `${workerName(worker.url)} closed before its last coverage was read`, inline: worker.inline });
      } else {
        this.closedWithoutSnapshot = true;
        this.errors.push(`${target.url ? `iframe ${target.url}` : 'an out-of-process iframe'} closed before its last coverage was read`);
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
    await Promise.all([...this.workers].map(([workerSession, worker]) => this.readWorker(workerSession, worker, reason)));
  }

  // A page's navigation tears its workers and out-of-process iframes down as soon as the new
  // document commits, well before Playwright's request event could get a snapshot in. So once a page
  // has one, each main-frame document request is held, in the browser, until they have been read.
  // Only they are: the page itself answers nothing while its navigation is held, and its coverage
  // survives the navigation anyway (RenderDocument off).
  private holdNavigations() {
    this.holdingNavigations ??= (async () => {
      const session = this.session!;
      // Both are sent at once: a page can navigate moments after its worker starts.
      const mainFrame = session.send('Page.getFrameTree').then(({ frameTree }) => frameTree.frame.id);
      session.on('Fetch.requestPaused', (e) => {
        void (async () => {
          if (e.frameId === (await mainFrame.catch(() => null))) {
            const reason = `navigation-start ${e.request.url}`;
            await Promise.all([
              ...[...this.frames].map(([frameSession, frame]) => this.readFrame(frameSession, frame, reason)),
              // A worker busy computing can't answer, and mustn't hold the app up: past the limit the
              // navigation goes ahead, and the worker closing unread flags the recording.
              ...[...this.workers].map(([workerSession, worker]) =>
                Promise.race([this.readWorker(workerSession, worker, reason), new Promise((resolve) => setTimeout(resolve, workerHoldMs))]),
              ),
            ]);
          }
          await session.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
        })();
      });
      await Promise.all([
        mainFrame,
        session.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] }),
      ]);
    })();
    return this.holdingNavigations;
  }

  /** Notes what Chrome says of a blob worker's script, and asks for its text. */
  private scriptParsed(sessionId: string, script: ParsedScript) {
    const inline = this.inlineWorkers.get(sessionId);
    if (!inline || inline.hash || script.url.startsWith('http')) return;
    inline.hash = script.hash;
    inline.sourceMapURL = script.sourceMapURL || undefined;
    const read = (async () => {
      const reply = await this.toTarget(sessionId, 'Debugger.getScriptSource', { scriptId: script.scriptId });
      inline.text = (reply.result as { scriptSource?: string } | undefined)?.scriptSource;
      await this.toTarget(sessionId, 'Debugger.disable');
    })();
    this.attaching.add(read);
    void read.finally(() => this.attaching.delete(read));
  }

  private async readWorker(workerSession: string, worker: TrackedWorker, reason: string) {
    const reply = await this.toTarget(workerSession, 'Profiler.getBestEffortCoverage');
    const result = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
    if (result) {
      for (const script of result) if (script.url) worker.scripts.add(script.url);
      this.snapshots.push({ reason: `${reason} (worker)`, scripts: result, workerScripts: [...worker.scripts], inline: worker.inline });
      worker.lastRead = reason;
    } else if (this.workers.has(workerSession)) {
      // A worker that closed mid-read is flagged by the detach handler instead.
      this.lostWorkers.push({ scripts: [...worker.scripts], error: `${workerName(worker.url)} snapshot at ${reason}: ${describeError(reply.error ?? reply)}`, inline: worker.inline });
    }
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
  snapshots: Snapshot[] = [];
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
  return { recorders, contextRecorders, ensureRecorder };
}

type Recording = Awaited<ReturnType<typeof installRecording>>;

/** What a recorder read since the last time it was drained. */
type Drained = { snapshots: Recorder['snapshots']; errors: string[]; incomplete: boolean; lostWorkers: LostWorker[] };

/** Adds a read to a test's files, and returns whether it leaves the record incomplete. */
function addSnapshot(snap: Snapshot, mapper: CoverageMapper, sets: FileSets, errors: string[]): boolean {
  mapper.addSnapshot(snap.scripts, sets);
  for (const url of snap.workerScripts ?? []) if (url.startsWith('http')) mapper.addWhole(url, sets);
  // Until its script is parsed, a worker has run nothing.
  const ran = snap.inline && (snap.inline.hash || snap.scripts.some((script) => !script.url.startsWith('http')));
  if (!ran || mapper.addInlineWorker(snap.inline!, sets) !== 'unknown') return false;
  const error = "a worker made from a blob ran code that isn't in the build";
  if (!errors.includes(error)) errors.push(error);
  return true;
}

/**
 * Makes up for workers whose last coverage was lost, and returns whether the record is incomplete
 * all the same. A worker's source map lists every project file built into it, so they all count as
 * loaded. That isn't enough for one that can load more code, or that was made from a blob niddy
 * can't trace to the build.
 */
function countLostWorkers(lost: LostWorker[], mapper: CoverageMapper, sets: FileSets, errors: string[]): boolean {
  let incomplete = false;
  for (const { scripts, error, inline } of lost) {
    const urls = scripts.filter((url) => url.startsWith('http'));
    for (const url of urls) mapper.addWhole(url, sets);
    const known = !inline || mapper.addInlineWorker(inline, sets) === 'whole';
    if (known && !urls.some((url) => mapper.canLoadMore(url))) continue;
    incomplete = true;
    errors.push(error);
  }
  return incomplete;
}

/**
 * Contexts made outside the test's own `context` fixture: in `beforeAll` (a page shared by a
 * serial group), in another fixture, or in the test body with `browser.newContext()`. They can
 * outlive a test, so they're recorded for the life of the worker, and each test's record takes
 * whatever ran in them since the previous test ended. That puts a `beforeAll` hook's work in the
 * first test after it, the test it set up.
 */
class WorkerContexts {
  private recordings = new Map<BrowserContext, Promise<Recording>>();
  private ownedByTest = new WeakSet<BrowserContext>();

  /** Wraps `browser.newContext()`, which `browser.newPage()` and Playwright's own fixture call too. */
  install(browser: Browser) {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
      const context = await newContext(options);
      this.track(context);
      return context;
    };
  }

  /** The test's own context, recorded by the test fixture instead. Marked before its first page. */
  markOwnedByTest(context: BrowserContext) {
    this.ownedByTest.add(context);
  }

  private track(context: BrowserContext) {
    // Recording starts with the context's first page: the service worker recorder needs a page,
    // and by then Playwright's fixture has marked the test's own context.
    const newPage = context.newPage.bind(context);
    context.newPage = async () => {
      const page = await newPage();
      if (this.ownedByTest.has(context)) return page;
      let recording = this.recordings.get(context);
      if (!recording) {
        recording = installRecording(context, page);
        this.recordings.set(context, recording);
      }
      // Wait for coverage to start, so nothing the caller does next with the page is missed.
      await (await recording).ensureRecorder(page);
      return page;
    };
    // Closing a context closes its pages, so read them first, as page.close() does.
    const close = context.close.bind(context);
    context.close = async (options) => {
      const recording = await this.recordings.get(context);
      if (recording) {
        await Promise.all([...recording.recorders.values()].map(async (pending) => (await pending).snapshot('context.close')));
      }
      return close(options);
    };
  }

  /** Reads every context, and returns what ran in them since the last drain. */
  async drain(): Promise<{ drained: Drained[]; pages: number }> {
    const drained: Drained[] = [];
    let pages = 0;
    for (const [context, pending] of this.recordings) {
      const recording = await pending;
      const pageRecorders = await Promise.all(recording.recorders.values());
      const all = [...pageRecorders, ...recording.contextRecorders];
      // snapshot(), not finish(): these recorders carry on into the next test.
      await Promise.all(all.map((rec) => rec.snapshot('test-end')));
      for (const rec of all) {
        const snapshots = rec.snapshots.splice(0);
        if (snapshots.length && pageRecorders.includes(rec)) pages++;
        drained.push({
          snapshots,
          errors: rec.errors.splice(0),
          incomplete: rec.closedWithoutSnapshot,
          lostWorkers: rec.lostWorkers?.splice(0) ?? [],
        });
        rec.closedWithoutSnapshot = false;
      }
      // A closed context has nothing more to give once read.
      if (context.pages().length === 0 && recording.recorders.size > 0) this.recordings.delete(context);
    }
    return { drained, pages };
  }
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
  /**
   * Event and state recording, for Explain: false (the default) records none. true, or an object
   * of settings, records actions, navigations, request and response metadata, console messages,
   * page errors, and cookie and storage key names, all redacted before they're written.
   */
  niddyEvents: boolean | NiddyEventOptions;
};

type NiddyWorkerFixtures = {
  /** IDs of the tests that have started in this worker process, oldest first. */
  niddyTestsInWorker: string[];
  /** Contexts made outside the test's own context, recorded for the life of the worker. */
  niddyWorkerContexts: WorkerContexts | undefined;
  /** This worker's coverage mappers, by the options they were made with. */
  niddyMappers: Map<string, CoverageMapper>;
};

export const test = base.extend<NiddyOptions & { niddyCoverage: void }, NiddyWorkerFixtures>({
  niddyDistDir: ['dist', { option: true }],
  niddyPublicPath: ['/', { option: true }],
  niddyOutDir: ['.niddy', { option: true }],
  niddySourcePrefix: ['src/', { option: true }],
  niddyEvents: [false, { option: true }],
  // A worker fixture lives as long as its worker process, so the list starts empty in every new
  // worker, including the one Playwright starts after a failure.
  niddyTestsInWorker: [
    async ({}, use) => {
      await use([]);
    },
    { scope: 'worker' },
  ],
  // Set up before any beforeAll hook, so a context made there is recorded from its first page.
  niddyWorkerContexts: [
    async ({ browser }, use) => {
      if (mode !== 'snapshot') return use(undefined);
      const contexts = new WorkerContexts();
      contexts.install(browser);
      await use(contexts);
    },
    { scope: 'worker', auto: true },
  ],
  // Playwright's own context comes from browser.newContext() too; mark it before its page exists.
  context: async ({ context, niddyWorkerContexts }, use) => {
    niddyWorkerContexts?.markOwnedByTest(context);
    await use(context);
  },
  // Reading source maps is slow, so a worker's tests share their mapper.
  niddyMappers: [
    async ({}, use) => {
      await use(new Map());
    },
    { scope: 'worker' },
  ],
  niddyCoverage: [
    async ({ context, page, niddyDistDir, niddyPublicPath, niddyOutDir, niddySourcePrefix, niddyEvents, niddyTestsInWorker, niddyMappers, niddyWorkerContexts }, use, testInfo) => {
      const startedAt = Date.now();
      const earlierTestsInWorker = [...niddyTestsInWorker];
      niddyTestsInWorker.push(testInfo.testId);
      await applyStress(context, page, stress);
      await applyIntervention(context, intervention);
      if (mode === 'off') return use();
      const root = process.cwd();
      // Checked before the test runs, so a mistake in the settings fails it rather than recording.
      const eventOptions = resolveEventOptions(forceEvents && niddyEvents === false ? true : niddyEvents);
      const events = eventOptions ? new EventRecorder(eventOptions, startedAt) : null;
      currentEvents = events;
      const [{ recorders, contextRecorders }] = await Promise.all([installRecording(context, page), events?.install(context, page)]);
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
        for (const snap of rec.snapshots) if (addSnapshot(snap, mapper, sets, errors)) incomplete = true;
        snapshotCount += rec.snapshots.length;
        errors.push(...rec.errors);
        if (rec.closedWithoutSnapshot) incomplete = true;
        if (countLostWorkers(rec.lostWorkers ?? [], mapper, sets, errors)) incomplete = true;
      }
      const shared = await niddyWorkerContexts?.drain();
      for (const part of shared?.drained ?? []) {
        for (const snap of part.snapshots) if (addSnapshot(snap, mapper, sets, errors)) incomplete = true;
        snapshotCount += part.snapshots.length;
        errors.push(...part.errors);
        if (part.incomplete) incomplete = true;
        if (countLostWorkers(part.lostWorkers, mapper, sets, errors)) incomplete = true;
      }

      const sorted = (s: Set<string>) => [...s].sort();
      const testIdentity = describeTest(testInfo, root);
      const attempt = describeAttempt(testInfo, earlierTestsInWorker, startedAt);
      const outDir = path.resolve(root, niddyOutDir, 'runs', runName);
      const recordName = recordFileName(testIdentity, attempt);
      // Read after coverage, so reading the end state never counts as the app's code running.
      const eventsFile = events ? `events/${recordName}` : null;
      if (events) {
        currentEvents = null;
        const recording = await events.finish(context, recordName, testIdentity.id);
        const json = JSON.stringify(recording);
        refuseSourcesContent(json, eventsFile!);
        fs.mkdirSync(path.join(outDir, 'events'), { recursive: true });
        fs.writeFileSync(path.join(outDir, eventsFile!), json);
      }
      const result = {
        schema: RECORD_SCHEMA,
        run: runName,
        mode,
        test: testIdentity,
        attempt,
        pagesRecorded: recorders.size + (shared?.pages ?? 0),
        snapshots: snapshotCount,
        incomplete,
        executed: sorted(sets.executed),
        evaluated: sorted(new Set([...sets.evaluated].filter((f) => !sets.executed.has(f)))),
        touched: sorted(new Set([...sets.executed, ...sets.evaluated])),
        // Script URLs and error messages are kept without query strings or credentials.
        unmappedScripts: sorted(new Set([...sets.unmappedScripts].map(withoutUrlSecrets))),
        sourceMaps: sorted(sets.sourceMaps),
        errors: errors.map(withoutUrlSecrets),
        env: { playwright: testInfo.config.version, browser: context.browser()?.version() ?? null, ...describeEnvironment(testInfo.config.workers ?? null) },
        events: events && eventsFile ? { file: eventsFile, policy: events.policy.id } : null,
        stress,
      };

      fs.mkdirSync(outDir, { recursive: true });
      const recordFile = path.join(outDir, recordName);
      const json = JSON.stringify(result, null, 2);
      refuseSourcesContent(json, recordFile);
      fs.writeFileSync(recordFile, json);
    },
    { auto: true },
  ],
});

// The running test's event recorder, for test.step. A worker runs one test at a time.
let currentEvents: EventRecorder | null = null;

// test.step boundaries split a run into windows for Explain, so niddy's `test` notes them. A test
// made with mergeTests() has a step of its own, which niddy doesn't see.
const originalStep = test.step;
const recordedStep = (title: string, body: (...args: unknown[]) => unknown, options?: object) =>
  originalStep.call(
    test,
    title,
    async (...args: unknown[]) => {
      const recorder = currentEvents;
      recorder?.step(title, 'begin');
      try {
        return await body(...args);
      } finally {
        recorder?.step(title, 'end');
      }
    },
    options,
  );
// Keeps test.step.skip and the rest.
test.step = Object.assign(recordedStep, originalStep) as typeof test.step;

export { expect };
export type { NiddyEventOptions, TextSource } from './events.ts';
