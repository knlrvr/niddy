// Stress for `niddy flake repro`: CPU throttling and added network latency, applied to every page
// of the test's context through the Chrome DevTools Protocol, and more workers, which the CLI
// passes to Playwright. The CLI hands the settings to the fixture in NIDDY_STRESS, and every
// record says what it ran under, so passing and failing runs are only compared under the same
// stress.

import type { BrowserContext, Page } from '@playwright/test';

export type Stress = {
  /** How many times slower the CPU runs, as in Chrome's CPU throttling: 4 is four times. */
  cpu?: number;
  /** Milliseconds added to every request's round trip. */
  latency?: number;
  /** Playwright workers the run used, when repro set them. */
  workers?: number;
};

/** Checks stress settings: each one optional, each a positive number. */
export function checkStress(stress: Stress): Stress {
  const out: Stress = {};
  for (const key of ['cpu', 'latency', 'workers'] as const) {
    const value = stress[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`--${key} must be a number above 0, not ${JSON.stringify(value)}.`);
    if (key === 'cpu' && value < 1) throw new Error('--cpu is a slowdown: 1 is normal speed, 4 is four times slower.');
    if (key === 'workers' && !Number.isInteger(value)) throw new Error('--workers must be a whole number.');
    out[key] = value;
  }
  return out;
}

/** The stress a run is under, from NIDDY_STRESS. Null when there is none. */
export function stressFromEnv(env: NodeJS.ProcessEnv = process.env): Stress | null {
  if (!env.NIDDY_STRESS) return null;
  const stress = checkStress(JSON.parse(env.NIDDY_STRESS) as Stress);
  return Object.keys(stress).length ? stress : null;
}

/** A short name for a stress setting, the same for the same settings: none, cpu4, cpu4-latency200. */
export function stressKey(stress: Stress | null | undefined): string {
  const parts = (['cpu', 'latency', 'workers'] as const).filter((k) => stress?.[k] !== undefined).map((k) => `${k}${stress![k]}`);
  return parts.length ? parts.join('-') : 'none';
}

async function stressPage(context: BrowserContext, page: Page, stress: Stress) {
  const session = await context.newCDPSession(page);
  if (stress.cpu) await session.send('Emulation.setCPUThrottlingRate', { rate: stress.cpu });
  if (stress.latency) {
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', { offline: false, latency: stress.latency, downloadThroughput: -1, uploadThroughput: -1 });
  }
}

/**
 * Applies `stress` to the test's page and to every page the context opens later. A later page
 * gets it as soon as Playwright reports it, so its very first request can go unthrottled.
 */
export async function applyStress(context: BrowserContext, page: Page, stress: Stress | null): Promise<void> {
  if (!stress || (!stress.cpu && !stress.latency)) return;
  context.on('page', (p) => void stressPage(context, p, stress).catch(() => {}));
  await stressPage(context, page, stress);
}
