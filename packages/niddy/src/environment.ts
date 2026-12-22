// The environment a test attempt ran in, for a record's `env`, so Explain can ask whether failures
// cluster on one machine, runner, time zone or build before it looks at the app.
//
// Only coarse, non-identifying facts: no host name, user name, paths or environment variable
// values other than the CI provider's own runner labels and build identity named below.

import os from 'node:os';

export type RunEnvironment = {
  /** Platform and kernel release, such as `linux 6.8.0`. */
  os: string;
  arch: string;
  node: string;
  cpus: number;
  cpuModel: string | null;
  memoryGb: number;
  /** The test process's time zone and locale: what test code computing dates sees. */
  timeZone: string | null;
  locale: string | null;
  /** The CI provider, `ci` for one niddy doesn't know, or null outside CI. */
  ci: string | null;
  /** GitHub Actions' runner OS, image and whether it's GitHub-hosted, such as `Linux ubuntu24 github-hosted`. */
  runner: string | null;
  /** NIDDY_BUILD, or the commit CI says it built. */
  build: string | null;
  /** Playwright's worker count for the run. */
  workers: number | null;
};

function ciProvider(env: NodeJS.ProcessEnv): string | null {
  if (env.GITHUB_ACTIONS === 'true') return 'github-actions';
  if (env.GITLAB_CI) return 'gitlab';
  if (env.CIRCLECI) return 'circleci';
  if (env.BUILDKITE) return 'buildkite';
  if (env.JENKINS_URL) return 'jenkins';
  if (env.TF_BUILD) return 'azure-pipelines';
  return env.CI && env.CI !== 'false' && env.CI !== '0' ? 'ci' : null;
}

const short = (value: string | undefined, max = 80) => (value ? value.slice(0, max) : null);

let cached: Omit<RunEnvironment, 'workers'> | null = null;

/** Describes this worker's environment. The machine part is read once per worker. */
export function describeEnvironment(workers: number | null, env: NodeJS.ProcessEnv = process.env): RunEnvironment {
  if (!cached || env !== process.env) {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    const runner = [env.RUNNER_OS, env.ImageOS, env.RUNNER_ENVIRONMENT].filter(Boolean).join(' ');
    const described = {
      os: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      node: process.version,
      cpus: os.cpus().length,
      cpuModel: short(os.cpus()[0]?.model?.trim()),
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
      timeZone: resolved.timeZone ?? null,
      locale: resolved.locale ?? null,
      ci: ciProvider(env),
      runner: short(runner),
      build: short(env.NIDDY_BUILD ?? env.GITHUB_SHA ?? env.CI_COMMIT_SHA ?? env.CIRCLE_SHA1 ?? env.BUILDKITE_COMMIT),
    };
    if (env !== process.env) return { ...described, workers };
    cached = described;
  }
  return { ...cached, workers };
}
