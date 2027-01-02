// Records coverage from the service workers and shared workers of one test's browser context.
//
// Both belong to the browser, not to a page, so the page-level auto-attach that reaches dedicated
// workers never sees them. This recorder opens a browser-level CDP session and watches for
// service_worker and shared_worker targets in this test's context. Browser-level auto-attach only
// works in flatten mode, which Playwright's CDPSession can't address, so each worker is attached to
// explicitly as soon as it's created and read with best-effort coverage, as dedicated workers
// are. Best-effort coverage keeps counts from before the attach. It can lose startup code to garbage
// collection, so each script is also passed on to be counted whole (Snapshot in playwright.ts).
//
// As a safety net, Playwright's own list of the context's service workers is compared with the
// ones recorded: any it saw that niddy didn't record marks the test incomplete. Playwright doesn't
// report shared workers, so they have no such check.
//
// A service worker whose coverage can't be read marks the test incomplete. That includes one the
// browser stopped before the end of the test: Chrome sends no event when it does, so the read
// times out after 5 s. Selection always runs incomplete tests; nothing is silently missed.
//
// A shared worker closes with the last page that uses it, and Chrome sends no event then either, so
// each read first asks which are still there. One that's gone is made up for from its source map, as
// a dedicated worker the page terminated is (countLostWorkers() in playwright.ts).

import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { InlineWorkerWatch, workerName, type InlineWorker } from './inline-workers.ts';
import type { ScriptCoverage } from './map-coverage.ts';
import type { LostWorker, Snapshot } from './playwright.ts';

type Reply = { result?: unknown; error?: unknown };
type TargetInfo = { targetId: string; type: string; url: string; browserContextId?: string };
type SharedWorker = { targetId: string; url: string; inline?: InlineWorker };

const TYPES = [{ type: 'service_worker' }, { type: 'shared_worker' }];

export class ContextWorkerRecorder {
  snapshots: Snapshot[] = [];
  /** Shared workers that closed unread. */
  lostWorkers: LostWorker[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private context: BrowserContext;
  private page: Page;
  private session?: CDPSession;
  private contextId?: string;
  /** Session ID to script URL, for the service workers being recorded. */
  private workers = new Map<string, string>();
  /** By session ID, the shared workers being recorded. */
  private sharedWorkers = new Map<string, SharedWorker>();
  private inlineWorkers = new InlineWorkerWatch((sessionId, method, params) => this.toTarget(sessionId, method, params));
  /** Script URLs of the service workers Playwright reported in this context. */
  private seenByPlaywright = new Set<string>();
  /** Script URLs niddy started recording. */
  private recorded = new Set<string>();
  private attaching = new Set<Promise<void>>();
  private nextId = 1;
  private pending = new Map<number, { sessionId: string; resolve: (reply: Reply) => void }>();

  constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
  }

  private toTarget(sessionId: string, method: string, params: object = {}): Promise<Reply> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.pending.set(id, { sessionId, resolve });
      this.session!.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch((e) =>
        resolve({ error: (e as Error).message }),
      );
      setTimeout(() => {
        if (this.pending.delete(id)) resolve({ error: `${method} timed out` });
      }, 5000);
    });
  }

  async start(): Promise<void> {
    this.context.on('serviceworker', (worker) => this.seenByPlaywright.add(worker.url()));
    // Without a browser handle (a persistent context) niddy can't attach; the safety net in
    // finish() still flags any service worker that shows up.
    const browser = this.context.browser();
    if (!browser) return;
    // Service workers from every context in the browser can attach; only this test's count.
    const [session, contextId] = await Promise.all([browser.newBrowserCDPSession(), this.findContextId()]);
    this.session = session;
    this.contextId = contextId;

    session.on('Target.receivedMessageFromTarget', (e: { sessionId: string; message: string }) => {
      const msg = JSON.parse(e.message) as { id?: number; method?: string; params?: unknown } & Reply;
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!.resolve(msg);
        this.pending.delete(msg.id);
      }
      const reading = this.inlineWorkers.event(e.sessionId, msg.method, msg.params);
      if (reading) this.waitFor(reading);
    });
    session.on('Target.targetCreated', (e: { targetInfo: TargetInfo }) => {
      if (e.targetInfo.browserContextId !== this.contextId) return;
      if (e.targetInfo.type === 'service_worker') this.waitFor(this.attach(e.targetInfo));
      else if (e.targetInfo.type === 'shared_worker') this.waitFor(this.attachShared(e.targetInfo));
    });
    // Reports existing targets too, then every new one.
    await session.send('Target.setDiscoverTargets', { discover: true, filter: TYPES });
  }

  /** Something the next snapshot waits for. */
  private waitFor(work: Promise<void>) {
    this.attaching.add(work);
    void work.finally(() => this.attaching.delete(work));
  }

  private async findContextId(): Promise<string | undefined> {
    const pageSession = await this.context.newCDPSession(this.page);
    const { targetInfo } = (await pageSession.send('Target.getTargetInfo')) as { targetInfo: { browserContextId?: string } };
    await pageSession.detach();
    return targetInfo.browserContextId;
  }

  private async attach(target: TargetInfo): Promise<void> {
    try {
      const { sessionId } = (await this.session!.send('Target.attachToTarget', { targetId: target.targetId, flatten: false })) as {
        sessionId: string;
      };
      const reply = await this.toTarget(sessionId, 'Profiler.enable');
      if (reply.error) throw new Error(JSON.stringify(reply.error).slice(0, 200));
      this.workers.set(sessionId, target.url);
      this.recorded.add(target.url);
    } catch (e) {
      this.closedWithoutSnapshot = true;
      this.errors.push(`service worker ${target.url}: coverage could not start: ${(e as Error).message}`);
    }
  }

  private async attachShared({ targetId, url }: TargetInfo): Promise<void> {
    let inline: InlineWorker | undefined;
    try {
      const { sessionId } = (await this.session!.send('Target.attachToTarget', { targetId, flatten: false })) as { sessionId: string };
      inline = this.inlineWorkers.start(sessionId, url);
      // Listed before it answers, so a snapshot can tell if it closed first.
      this.sharedWorkers.set(sessionId, { targetId, url, inline });
      const reply = await this.toTarget(sessionId, 'Profiler.enable');
      if (reply.error && this.sharedWorkers.delete(sessionId)) throw new Error(JSON.stringify(reply.error).slice(0, 200));
    } catch (e) {
      this.lostWorkers.push({ scripts: [url], error: `${workerName(url, 'shared worker')}: coverage could not start: ${(e as Error).message}`, inline });
    }
  }

  /**
   * Drops the shared workers that have closed, so nothing waits for an answer from them. Asked even
   * when none is known: Chrome's answer comes after its news of any worker that just started.
   */
  private async dropClosed(): Promise<void> {
    const reply = await this.session?.send('Target.getTargets', { filter: TYPES }).catch(() => null);
    // No answer means the browser is gone, and each read says so itself.
    if (!reply) return;
    const open = new Set(reply.targetInfos.map((target) => target.targetId));
    for (const [sessionId, { targetId, url, inline }] of this.sharedWorkers) {
      if (open.has(targetId)) continue;
      this.sharedWorkers.delete(sessionId);
      this.inlineWorkers.stop(sessionId);
      this.lostWorkers.push({ scripts: [url], error: `${workerName(url, 'shared worker')} closed before its last coverage was read`, inline });
      for (const [id, waiting] of this.pending) {
        if (waiting.sessionId === sessionId && this.pending.delete(id)) waiting.resolve({ error: 'closed before it answered' });
      }
    }
  }

  private async readShared(reason: string): Promise<void> {
    await Promise.all(
      [...this.sharedWorkers].map(async ([sessionId, { url, inline }]) => {
        const reply = await this.toTarget(sessionId, 'Profiler.getBestEffortCoverage');
        const scripts = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
        const workerScripts = [...new Set([url, ...(scripts ?? []).map((s) => s.url)])];
        if (scripts) this.snapshots.push({ reason: `${reason} (shared worker)`, scripts, workerScripts, inline });
        else this.lostWorkers.push({ scripts: [url], error: `${workerName(url, 'shared worker')} at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`, inline });
      }),
    );
  }

  async snapshot(reason: string): Promise<void> {
    await this.dropClosed();
    await Promise.all(this.attaching);
    // One can close while another attaches.
    await this.dropClosed();
    await this.readShared(reason);
    for (const [sessionId, url] of this.workers) {
      const reply = await this.toTarget(sessionId, 'Profiler.getBestEffortCoverage');
      const scripts = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
      if (scripts) {
        const workerScripts = [...new Set([url, ...scripts.map((s) => s.url)])];
        this.snapshots.push({ reason: `${reason} (service worker)`, scripts, workerScripts });
      } else {
        this.closedWithoutSnapshot = true;
        this.errors.push(`service worker ${url} at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`);
      }
    }
  }

  async finish(): Promise<void> {
    if (this.session) {
      await this.snapshot('test-end');
      await this.session.detach().catch(() => {});
    }
    for (const url of this.seenByPlaywright) {
      if (this.recorded.has(url)) continue;
      this.closedWithoutSnapshot = true;
      this.errors.push(`service worker ${url} ran but was never recorded`);
    }
  }
}
