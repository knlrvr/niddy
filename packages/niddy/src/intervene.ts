// Interventions for `niddy flake verify`: a change to a run that should make a flaky test fail
// more often if Explain's explanation is right, such as delaying one response.
//
// NIDDY_INTERVENE holds JSON, set by `flake verify` for its intervention batches only:
//   { "delay": { "method": "GET", "path": "^/api/member$", "ms": 300 } }
// `path` is a regular expression matched against the request URL's path; `method` is optional.
// The delay is applied with context.route, so it holds for every page of the test's context.
//
// A route of any kind turns on request interception for the whole context, which slows every
// request a little. So verify's control batches get a sham: the same route with `ms: 0`.

import type { BrowserContext } from '@playwright/test';

export type Intervention = { delay: { method: string | null; path: string; ms: number } };

/** Checks an intervention, throwing on anything malformed. */
export function checkIntervention(value: unknown): Intervention {
  const delay = (value as { delay?: Record<string, unknown> } | null)?.delay;
  if (!delay || typeof delay.path !== 'string' || typeof delay.ms !== 'number' || !(delay.ms >= 0 && delay.ms <= 60_000)) {
    throw new Error(`NIDDY_INTERVENE must be {"delay":{"path":"<regex>","ms":<0 to 60000>,"method":"GET"?}}, not ${JSON.stringify(value)}`);
  }
  new RegExp(delay.path);
  const method = typeof delay.method === 'string' && delay.method ? delay.method.toUpperCase() : null;
  return { delay: { method, path: delay.path, ms: delay.ms } };
}

/** The intervention in NIDDY_INTERVENE, or null. */
export function interventionFromEnv(env: NodeJS.ProcessEnv = process.env): Intervention | null {
  const raw = env.NIDDY_INTERVENE;
  return raw ? checkIntervention(JSON.parse(raw)) : null;
}

/** Applies an intervention to a test's context, before the test runs. */
export async function applyIntervention(context: BrowserContext, intervention: Intervention | null): Promise<void> {
  if (!intervention) return;
  const { method, path, ms } = intervention.delay;
  const pattern = new RegExp(path);
  await context.route(
    (url) => pattern.test(url.pathname),
    async (route) => {
      if (ms > 0 && (!method || route.request().method() === method)) await new Promise((resolve) => setTimeout(resolve, ms));
      await route.fallback();
    },
  );
}
