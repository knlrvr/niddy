// Records the service workers and shared workers of one test's browser context.
//
// Both belong to the browser, not to a page, so the page-level auto-attach that reaches dedicated
// workers never sees them. This recorder opens a browser-level CDP session and watches for
// service_worker and shared_worker targets in this test's context.
//
// Service workers are attached to as soon as they're created (browser-level auto-attach only works
// in flatten mode, which Playwright's CDPSession can't address) and read with best-effort coverage,
// as dedicated workers are. Best-effort coverage keeps counts from before the attach. It can lose
// startup code to garbage collection, so each script is also passed on to be counted whole (Snapshot
// in playwright.ts). The browser stops a service worker when it likes, and Chrome sends no event, so
// each read first asks which are still there. One that's gone is made up for from its source map, as
// a dedicated worker the page terminated is (countLostWorkers() in playwright.ts). One that starts
// again is a new one to record.
//
// Shared workers are never attached to: in Chrome, a page that reloads while a debugger is attached
// to its shared worker never hears from that worker again, which breaks the app under test. So niddy
// only notes that one ran, and counts it as lost: every project file in its source map is loaded.
//
// As a safety net, Playwright's own list of the context's service workers is compared with the
// ones recorded, and any that niddy didn't record counts as lost too. Playwright doesn't report
// shared workers, so they have no such check.

import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { inlineFromUrl, workerName } from './inline-workers.ts';
import type { ScriptCoverage } from './map-coverage.ts';
import type { LostWorker, Snapshot } from './playwright.ts';

type Reply = { result?: unknown; error?: unknown };
type TargetInfo = { targetId: string; type: string; url: string; browserContextId?: string };
type ServiceWorker = { targetId: string; url: string };

const TYPES = [{ type: 'service_worker' }, { type: 'shared_worker' }];

export class ContextWorkerRecorder {
  snapshots: Snapshot[] = [];
  /** Service workers that stopped unread, and every shared worker. */
  lostWorkers: LostWorker[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private context: BrowserContext;
  private page: Page;
  private session?: CDPSession;
  private contextId?: string;
  /** By session ID, the service workers being recorded. */
  private workers = new Map<string, ServiceWorker>();
  /** By target ID, the script URLs of the shared workers that ran since the last snapshot. */
  private sharedWorkers = new Map<string, string>();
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

    session.on('Target.receivedMessageFromTarget', (e: { message: string }) => {
      const msg = JSON.parse(e.message) as { id?: number } & Reply;
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!.resolve(msg);
        this.pending.delete(msg.id);
      }
    });
    session.on('Target.targetCreated', (e: { targetInfo: TargetInfo }) => {
      if (e.targetInfo.browserContextId !== this.contextId) return;
      if (e.targetInfo.type === 'shared_worker') this.sharedWorkers.set(e.targetInfo.targetId, e.targetInfo.url);
      if (e.targetInfo.type !== 'service_worker') return;
      const attach = this.attach(e.targetInfo);
      this.attaching.add(attach);
      void attach.finally(() => this.attaching.delete(attach));
    });
    // Reports existing targets too, then every new one.
    await session.send('Target.setDiscoverTargets', { discover: true, filter: TYPES });
  }

  private async findContextId(): Promise<string | undefined> {
    const pageSession = await this.context.newCDPSession(this.page);
    const { targetInfo } = (await pageSession.send('Target.getTargetInfo')) as { targetInfo: { browserContextId?: string } };
    await pageSession.detach();
    return targetInfo.browserContextId;
  }

  private async attach({ targetId, url }: TargetInfo): Promise<void> {
    this.recorded.add(url);
    try {
      const { sessionId } = (await this.session!.send('Target.attachToTarget', { targetId, flatten: false })) as { sessionId: string };
      // Listed before it answers, so a snapshot can tell if it stopped first.
      this.workers.set(sessionId, { targetId, url });
      const reply = await this.toTarget(sessionId, 'Profiler.enable');
      if (reply.error && this.workers.delete(sessionId)) throw new Error(JSON.stringify(reply.error).slice(0, 200));
    } catch (e) {
      this.lostWorkers.push({ scripts: [url], error: `service worker ${url}: coverage could not start: ${(e as Error).message}` });
    }
  }

  /**
   * Drops the workers that are gone, so nothing waits for an answer from them. Asked even when none
   * is known: Chrome's answer comes after its news of any worker that just started.
   */
  private async dropClosed(): Promise<void> {
    const reply = await this.session?.send('Target.getTargets', { filter: TYPES }).catch(() => null);
    // No answer means the browser is gone, and each read says so itself.
    const open = reply && new Set(reply.targetInfos.map((target) => target.targetId));
    for (const [targetId, url] of this.sharedWorkers) {
      const inline = url.startsWith('http') ? undefined : inlineFromUrl(url);
      this.lostWorkers.push({ scripts: [url], error: `${workerName(url, 'shared worker')} can run code niddy can't trace`, inline });
      if (!open?.has(targetId)) this.sharedWorkers.delete(targetId);
    }
    if (!open) return;
    for (const [sessionId, { targetId, url }] of this.workers) {
      if (open.has(targetId)) continue;
      this.workers.delete(sessionId);
      this.lostWorkers.push({ scripts: [url], error: `service worker ${url} stopped before its last coverage was read` });
      for (const [id, waiting] of this.pending) {
        if (waiting.sessionId === sessionId && this.pending.delete(id)) waiting.resolve({ error: 'stopped before it answered' });
      }
    }
  }

  async snapshot(reason: string): Promise<void> {
    await this.dropClosed();
    await Promise.all(this.attaching);
    await Promise.all(
      [...this.workers].map(async ([sessionId, { url }]) => {
        const reply = await this.toTarget(sessionId, 'Profiler.getBestEffortCoverage');
        const scripts = (reply.result as { result?: ScriptCoverage[] } | undefined)?.result;
        const workerScripts = [...new Set([url, ...(scripts ?? []).map((s) => s.url)])];
        if (scripts) this.snapshots.push({ reason: `${reason} (service worker)`, scripts, workerScripts });
        else this.lostWorkers.push({ scripts: [url], error: `service worker ${url} at ${reason}: ${JSON.stringify(reply.error ?? reply).slice(0, 200)}` });
      }),
    );
  }

  async finish(): Promise<void> {
    if (this.session) {
      await this.snapshot('test-end');
      await this.session.detach().catch(() => {});
    }
    for (const url of this.seenByPlaywright) {
      if (this.recorded.has(url)) continue;
      this.lostWorkers.push({ scripts: [url], error: `service worker ${url} ran but was never recorded` });
    }
  }
}
