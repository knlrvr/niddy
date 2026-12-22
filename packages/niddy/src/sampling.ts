// Shadow mode, selective mode, and which pull requests are audited.
//
// Shadow mode, the default for a new repo, works out and reports the selection but runs the
// whole suite, so every run is a full one the audit can check. Selective mode runs the selection,
// except on a pull request sampled for audit, which runs everything so the audit can check what
// the selection would have skipped. Merges to main are always audited: main runs the full suite
// to record its map anyway.
//
// A pull request is sampled when the SHA-256 of its number, read as a fraction of 2^32, is below
// the audit share (10% by default). The same number always gets the same answer, so rerunning a
// pull request's checks can't dodge an audit or add one, and nobody chooses which ones are checked.

import crypto from 'node:crypto';
import type { Mode } from './config.ts';

/** Whether a pull request is among the share audited with a full run. */
export function sampledForAudit(pullRequest: number, share: number): boolean {
  if (share >= 1) return true;
  if (share <= 0) return false;
  const hash = crypto.createHash('sha256').update(`niddy audit sample ${pullRequest}`).digest();
  return hash.readUInt32BE(0) / 2 ** 32 < share;
}

export type RunPlan = {
  /** What `select --run` runs. */
  runs: 'selection' | 'everything';
  /** Whether the run is one `niddy audit` records. */
  audited: boolean;
  reason: string;
};

const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;

/** What to run and whether to audit it, for a mode and a pull request (null off one, such as on main). */
export function runPlan(mode: Mode, pullRequest: number | null, share: number): RunPlan {
  if (mode === 'shadow') {
    return { runs: 'everything', audited: true, reason: 'Shadow mode: the whole suite runs, and the selection is what selective mode would have run' };
  }
  if (pullRequest === null) {
    return { runs: 'selection', audited: true, reason: 'Selective mode, with no pull request: on main the full run is audited; elsewhere the selection runs' };
  }
  if (sampledForAudit(pullRequest, share)) {
    return { runs: 'everything', audited: true, reason: `Selective mode: pull request #${pullRequest} is in the ${pct(share)} sampled for audit, so the whole suite runs` };
  }
  return { runs: 'selection', audited: false, reason: `Selective mode: pull request #${pullRequest} isn't in the ${pct(share)} sampled for audit, so the selection runs` };
}
