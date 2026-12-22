// Asking for the whole suite by hand. A person can always overrule selection:
//
// - `[run-all]` in a commit message on the branch (merge base to HEAD), or in the pull request's title.
// - The `niddy: run-all` label on the pull request.
// - A changed file matching the config's runEverything globs (safety.ts).
//
// niddy doesn't call a code host's API. The title and labels come in through the environment:
// NIDDY_PR_TITLE, and NIDDY_PR_LABELS as a JSON array or a comma-separated list (and the number,
// which the audit records, as NIDDY_PR_NUMBER). In GitHub Actions they're read from the pull
// request event (GITHUB_EVENT_PATH) when those aren't set, so a label
// added after the run started needs the workflow to run again on `labeled`.

import fs from 'node:fs';

export const RUN_ALL_MARKER = '[run-all]';
export const RUN_ALL_LABEL = 'niddy: run-all';

export type PullRequestInfo = { title: string | null; labels: string[]; number: number | null };
export type Override = { rule: 'override'; reason: string };

/** A pull request number from text, or null when it isn't a positive whole number. */
function pullRequestNumber(text: string): number | null {
  return /^\d+$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null;
}

/** Labels from a JSON array of names, or a comma- or newline-separated list. */
export function parseLabels(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((l) => String(typeof l === 'object' && l !== null && 'name' in l ? (l as { name: unknown }).name : l).trim()).filter(Boolean);
  }
  return trimmed.split(/[,\n]/).map((l) => l.trim()).filter(Boolean);
}

/** The pull request's title and labels, from NIDDY_PR_TITLE and NIDDY_PR_LABELS, else GitHub's event file. */
export function pullRequestFromEnv(env: NodeJS.ProcessEnv = process.env): PullRequestInfo {
  let event: { pull_request?: { title?: string; labels?: { name: string }[]; number?: number } } | null = null;
  if (env.GITHUB_EVENT_PATH && (env.NIDDY_PR_TITLE === undefined || env.NIDDY_PR_LABELS === undefined || env.NIDDY_PR_NUMBER === undefined)) {
    try {
      event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {
      event = null;
    }
  }
  const pr = event?.pull_request;
  return {
    title: env.NIDDY_PR_TITLE ?? pr?.title ?? null,
    labels: env.NIDDY_PR_LABELS !== undefined ? parseLabels(env.NIDDY_PR_LABELS) : (pr?.labels ?? []).map((l) => l.name),
    number: env.NIDDY_PR_NUMBER !== undefined ? pullRequestNumber(env.NIDDY_PR_NUMBER) : (pr?.number ?? null),
  };
}

const hasMarker = (text: string) => text.toLowerCase().includes(RUN_ALL_MARKER);

/** Why a person asked for the whole suite: one reason per commit, the title and the label. */
export function overrides(commits: { sha: string; message: string }[], pr: Pick<PullRequestInfo, 'title' | 'labels'>): Override[] {
  const out: Override[] = [];
  for (const c of commits) {
    if (hasMarker(c.message)) out.push({ rule: 'override', reason: `Commit ${c.sha.slice(0, 12)} has ${RUN_ALL_MARKER} in its message` });
  }
  if (pr.title && hasMarker(pr.title)) out.push({ rule: 'override', reason: `The pull request's title has ${RUN_ALL_MARKER}: "${pr.title}"` });
  if (pr.labels.some((l) => l.trim().toLowerCase() === RUN_ALL_LABEL)) out.push({ rule: 'override', reason: `The pull request has the "${RUN_ALL_LABEL}" label` });
  return out;
}
