// Whether a map can still answer for a pull request. A map is read through what built and ran
// it: the build's inputs, the dependencies, the collector that recorded it, Playwright and the
// browser, and how the build wrote its source maps. If any of these differs, the same source can
// run differently or be attributed differently, so the map's answers no longer hold and the whole
// suite runs, naming what changed.
//
// Some of this is known before any test runs: the build's inputs, the lockfile, this collector's
// version and the installed Playwright. The browser's version and how the pull request's build
// wrote its source maps are only known once its tests run, from their records, so those two are
// compared against the map after the run.

import { collectorVersion, gitRoot, type MapMeta } from './coverage-map.ts';
import { fingerprintBuild, hashLockfile, installedVersion, type BuildFingerprint, type LockfileHash } from './fingerprint.ts';

export type MapMismatch = 'map-build' | 'map-lockfile' | 'map-collector' | 'map-playwright' | 'map-browser' | 'map-source-maps';

/** What the pull request has, for each thing the map was built against. A field left out isn't compared. */
export type CurrentState = {
  build?: BuildFingerprint | null;
  lockfile?: LockfileHash | null;
  collectorVersion?: string;
  playwrightVersion?: string | null;
  browserVersion?: string | null;
  sourceMapIdentity?: string[] | null;
};

/** A build input's key, as a person would name it. */
function inputName(key: string): string {
  if (key.startsWith('file:')) return key.slice(5);
  if (key.startsWith('env:')) return `the ${key.slice(4)} environment variable`;
  if (key.startsWith('bundler:')) return key.slice(8);
  if (key === 'package.json#scripts.build') return 'the build script in package.json';
  if (key === 'package.json#browserslist') return 'browserslist in package.json';
  return key;
}

/** Each build input that differs, named: changed, new or gone, sorted by input key (bundler:, env:, file:, package.json#). Bundler versions are shown. */
export function buildDifferences(map: BuildFingerprint, current: BuildFingerprint): string[] {
  const out: string[] = [];
  const keys = [...new Set([...Object.keys(map.inputs), ...Object.keys(current.inputs)])].sort();
  for (const key of keys) {
    const before = map.inputs[key];
    const after = current.inputs[key];
    if (before === after) continue;
    const name = inputName(key);
    if (before === undefined) out.push(`${name} is a new input`);
    else if (after === undefined) out.push(`${name} is no longer an input`);
    else if (key.startsWith('bundler:')) out.push(`${name} went from ${before} to ${after}`);
    else out.push(`${name} changed`);
  }
  return out;
}

const version = (v: string | null | undefined) => v ?? 'an unknown version';

/**
 * Why the map no longer answers for the pull request, one reason per thing that differs, or none.
 * Only the fields `current` has are compared.
 */
export function mapMismatches(meta: MapMeta, current: CurrentState): { rule: MapMismatch; reason: string }[] {
  const out: { rule: MapMismatch; reason: string }[] = [];

  if (current.build !== undefined) {
    if (!meta.build) out.push({ rule: 'map-build', reason: "The map doesn't say what build it ran against, so niddy can't tell this build matches" });
    else if (!current.build) out.push({ rule: 'map-build', reason: "niddy couldn't fingerprint this build to compare it with the map's" });
    else if (meta.build.fingerprint !== current.build.fingerprint) {
      const what = buildDifferences(meta.build, current.build);
      out.push({ rule: 'map-build', reason: `The build doesn't match the one the map ran against: ${what.join(', ') || 'its fingerprint changed'}` });
    }
  }

  if (current.lockfile !== undefined) {
    const before = meta.lockfile;
    const after = current.lockfile;
    if (before && after && before.path !== after.path) {
      out.push({ rule: 'map-lockfile', reason: `The map was recorded with ${before.path}, and the lockfile is now ${after.path}` });
    } else if (before && after && before.hash !== after.hash) {
      out.push({ rule: 'map-lockfile', reason: `${after.path} has changed since the map was recorded, so the installed dependencies may differ` });
    } else if (before && !after) {
      out.push({ rule: 'map-lockfile', reason: `The map was recorded with ${before.path}, and there's no lockfile now` });
    } else if (!before && after) {
      out.push({ rule: 'map-lockfile', reason: `The map was recorded without a lockfile, and there's ${after.path} now` });
    }
  }

  if (current.collectorVersion !== undefined && meta.collectorVersion !== current.collectorVersion) {
    out.push({
      rule: 'map-collector',
      reason: `niddy ${meta.collectorVersion || 'of an unknown version'} recorded the map, and this is niddy ${current.collectorVersion}, which may record differently`,
    });
  }

  if (current.playwrightVersion !== undefined && (!meta.playwrightVersion || meta.playwrightVersion !== current.playwrightVersion)) {
    out.push({
      rule: 'map-playwright',
      reason: `Playwright ${version(meta.playwrightVersion)} recorded the map, and Playwright ${version(current.playwrightVersion)} is installed`,
    });
  }

  if (current.browserVersion !== undefined && (!meta.browserVersion || meta.browserVersion !== current.browserVersion)) {
    out.push({ rule: 'map-browser', reason: `The map ran on browser ${version(meta.browserVersion)}, and these tests ran on ${version(current.browserVersion)}` });
  }

  if (current.sourceMapIdentity !== undefined) {
    const before = meta.sourceMapIdentity;
    const after = current.sourceMapIdentity;
    if (!before || !after) {
      out.push({ rule: 'map-source-maps', reason: "niddy can't tell whether this build writes its source maps the way the map's did" });
    } else {
      const gone = before.filter((k) => !after.includes(k));
      const added = after.filter((k) => !before.includes(k));
      // A build that names its sources a way the map's didn't may resolve them differently. One
      // that only uses fewer of the map's ways just loaded fewer scripts.
      if (added.length) {
        const detail = [`now ${added.join('; ')}`, gone.length ? `the map had ${gone.join('; ')}` : ''].filter(Boolean).join(', ');
        out.push({ rule: 'map-source-maps', reason: `This build writes its source maps differently from the map's: ${detail}` });
      }
    }
  }

  return out;
}

/**
 * What can be known about the pull request before its tests run, in the project directory: the
 * build's inputs (the same files and environment variables the map's fingerprint named), the
 * lockfile, this collector's version and the installed Playwright.
 */
export function stateBeforeRun(projectDir: string, meta: MapMeta): CurrentState {
  const keys = Object.keys(meta.build?.inputs ?? {});
  const build = fingerprintBuild(projectDir, {
    files: keys.filter((k) => k.startsWith('file:')).map((k) => k.slice(5)),
    env: keys.filter((k) => k.startsWith('env:')).map((k) => k.slice(4)),
  });
  return {
    build,
    lockfile: hashLockfile(projectDir, gitRoot(projectDir) ?? undefined),
    collectorVersion: collectorVersion(),
    playwrightVersion: installedVersion(projectDir, '@playwright/test') ?? installedVersion(projectDir, 'playwright'),
  };
}
