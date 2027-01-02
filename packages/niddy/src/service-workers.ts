// Records coverage from the service workers of one test's browser context.
//
// A service worker belongs to the browser, not to a page, so the page-level auto-attach that
// reaches dedicated workers never sees it. This recorder opens a browser-level CDP session and
// watches for service_worker targets in this test's context. Browser-level auto-attach only works
// in flatten mode, which Playwright's CDPSession can't address, so each worker is attached to
// explicitly as soon as it's created and read with best-effort coverage, as dedicated workers
// are. Best-effort coverage keeps counts from before the attach. It can lose startup code to garbage
// collection, so each script is also passed on to be counted whole (Snapshot in playwright.ts).
//
// As a safety net, Playwright's own list of the context's service workers is compared with the
// ones recorded: any it saw that niddy didn't record marks the test incomplete.
//
// A service worker whose coverage can't be read marks the test incomplete. That includes one the
// browser stopped before the end of the test: Chrome sends no event when it does, so the read
// times out after 5 s. Selection always runs incomplete tests; nothing is silently missed.

import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import type { ScriptCoverage } from './map-coverage.ts';

type Reply = { result?: unknown; error?: unknown };
type TargetInfo = { targetId: string; type: string; url: string; browserContextId?: string };

export class ServiceWorkerRecorder {
  snapshots: { reason: string; scripts: ScriptCoverage[]; workerScripts: string[] }[] = [];
  errors: string[] = [];
  closedWithoutSnapshot = false;
  private context: BrowserContext;
  private page: Page;
  private session?: CDPSession;
  private contextId?: string;
  /** Session ID to script URL, for the service workers being recorded. */
  private workers = new Map<string, string>();
  /** Script URLs of the service workers Playwright reported in this context. */
  private seenByPlaywright = new Set<string>();
  /** Script URLs niddy started recording. */
  private recorded = new Set<string>();
  private attaching = new Set<Promise<void>>();
  private nextId = 1;
  private pending = new Map<number, (reply: Reply) => void>();

  constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
  }

  private toTarget(sessionId: string, method: string, params: object = {}): Promise<Reply> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.pending.set(id, resolve);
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
        this.pending.get(msg.id)!(msg);
        this.pending.delete(msg.id);
      }
    });
    session.on('Target.targetCreated', (e: { targetInfo: TargetInfo }) => {
      if (e.targetInfo.type !== 'service_worker' || e.targetInfo.browserContextId !== this.contextId) return;
      const attach = this.attach(e.targetInfo);
      this.attaching.add(attach);
      void attach.finally(() => this.attaching.delete(attach));
    });
    // Reports existing targets too, then every new one.
    await session.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'service_worker' }] });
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

  async snapshot(reason: string): Promise<void> {
    await Promise.all(this.attaching);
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
