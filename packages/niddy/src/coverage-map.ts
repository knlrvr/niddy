// A run's records gathered into one map: each test and the files it touched, and each file and
// the tests that touched it. `niddy record` writes one per commit to <dir>/maps/<commit>.json.gz,
// and selection reads it.
//
// A test's attempts are merged: a file counts if any attempt touched it, and the test is
// incomplete if any attempt was, so selection always runs it. Its status and duration are the
// latest attempt's.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { BuildFingerprint, LockfileHash } from './fingerprint.ts';
import { refuseSourcesContent } from './privacy.ts';

/** Version of the map format. A reader refuses any other. */
// 2 added `lockfile`, `build` and `sourceMapIdentity` to the metadata. 3 added each test's tags.
export const MAP_SCHEMA = 3;

/** The fields of a record (.niddy/runs/<run>/*.json) that a map needs. */
export type RunRecord = {
  schema: number;
  /** `tags` from record schema 5. */
  test: { id?: string; file: string; titlePath: string[]; project: string; tags?: string[] };
  /** `startedAt` from record schema 6. */
  attempt: { retry: number; status: string; durationMs: number; startedAt?: number };
  incomplete: boolean;
  touched: string[];
  /** The touched files whose functions ran; the rest were only loaded. */
  executed?: string[];
  /** What went wrong reading coverage, if anything. */
  errors?: string[];
  /** From record schema 3. */
  env?: { playwright: string | null; browser: string | null };
  /** From record schema 4. */
  sourceMaps?: string[];
};

export type MapTest = {
  file: string;
  titlePath: string[];
  project: string;
  /** Null when the records are too old to have tags. */
  tags: string[] | null;
  touched: string[];
  incomplete: boolean;
  status: string;
  durationMs: number;
  attempts: number;
};

export type MapMeta = {
  commit: string | null;
  /** True when the working tree had uncommitted changes, so the map may not match the commit. */
  dirty: boolean | null;
  repository: string | null;
  run: string;
  playwrightVersion: string | null;
  browserVersion: string | null;
  collectorVersion: string;
  /** The lockfile nearest the project, and its hash. */
  lockfile: LockfileHash | null;
  /** The build's inputs, hashed. Null when no one fingerprinted the build. */
  build: BuildFingerprint | null;
  /**
   * How the run's source maps named project files (see sourceMapIdentity in map-coverage.ts), or
   * null when a record is too old to say.
   */
  sourceMapIdentity: string[] | null;
};

export type CoverageMap = {
  schema: typeof MAP_SCHEMA;
  meta: MapMeta;
  /** By test ID. */
  tests: Record<string, MapTest>;
  /** By source file: the IDs of the tests that touched it. */
  files: Record<string, string[]>;
};

/** One logical test across its attempts. Schema 1 records have no test ID. */
export function testKey(r: RunRecord): string {
  return r.test.id ?? `${r.test.project}|${r.test.file}|${r.test.titlePath.join(' › ')}`;
}

/** The run's records, oldest attempt of each test first. */
export function readRun(dir: string, run: string): RunRecord[] {
  const runDir = path.join(dir, 'runs', run);
  return fs
    .readdirSync(runDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')) as RunRecord)
    .sort(
      (a, b) =>
        `${a.test.file} ${a.test.titlePath.join(' ')}`.localeCompare(`${b.test.file} ${b.test.titlePath.join(' ')}`) ||
        a.test.project.localeCompare(b.test.project) ||
        a.attempt.retry - b.attempt.retry,
    );
}

/** The runs in <dir>/runs, newest first. */
export function listRuns(dir: string): string[] {
  const runs = path.join(dir, 'runs');
  if (!fs.existsSync(runs)) return [];
  return fs
    .readdirSync(runs)
    .filter((d) => fs.statSync(path.join(runs, d)).isDirectory())
    .sort((a, b) => fs.statSync(path.join(runs, b)).mtimeMs - fs.statSync(path.join(runs, a)).mtimeMs);
}

/** One value, or every distinct one joined, or null if no record says. */
function single(values: (string | null | undefined)[]): string | null {
  const distinct = [...new Set(values.filter((v): v is string => !!v))].sort();
  return distinct.length ? distinct.join(', ') : null;
}

export function buildMap(records: RunRecord[], meta: Omit<MapMeta, 'playwrightVersion' | 'browserVersion' | 'sourceMapIdentity'>): CoverageMap {
  const byTest = new Map<string, RunRecord[]>();
  for (const r of records) byTest.set(testKey(r), [...(byTest.get(testKey(r)) ?? []), r]);

  const tests: Record<string, MapTest> = {};
  const files = new Map<string, Set<string>>();
  for (const id of [...byTest.keys()].sort()) {
    const attempts = byTest.get(id)!;
    const latest = attempts.reduce((a, b) => (b.attempt.retry > a.attempt.retry ? b : a));
    const touched = [...new Set(attempts.flatMap((r) => r.touched))].sort();
    tests[id] = {
      file: latest.test.file,
      titlePath: latest.test.titlePath,
      project: latest.test.project,
      tags: latest.test.tags ?? null,
      touched,
      incomplete: attempts.some((r) => r.incomplete),
      status: latest.attempt.status,
      durationMs: latest.attempt.durationMs,
      attempts: attempts.length,
    };
    for (const f of touched) files.set(f, (files.get(f) ?? new Set()).add(id));
  }

  return {
    schema: MAP_SCHEMA,
    meta: {
      ...meta,
      playwrightVersion: single(records.map((r) => r.env?.playwright)),
      browserVersion: single(records.map((r) => r.env?.browser)),
      sourceMapIdentity: records.every((r) => r.sourceMaps) ? [...new Set(records.flatMap((r) => r.sourceMaps!))].sort() : null,
    },
    tests,
    files: Object.fromEntries([...files.keys()].sort().map((f) => [f, [...files.get(f)!].sort()])),
  };
}

export function writeMap(file: string, map: CoverageMap): void {
  const json = JSON.stringify(map);
  refuseSourcesContent(json, file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, zlib.gzipSync(json));
}

/** Reads a map, and refuses one from another schema or whose file index disagrees with its tests. */
export function readMap(file: string): CoverageMap {
  const map = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) as CoverageMap;
  if (map.schema !== MAP_SCHEMA) throw new Error(`${file} is map schema ${map.schema}; this niddy reads schema ${MAP_SCHEMA}.`);
  const pairs = (m: CoverageMap) => ({
    fromTests: Object.entries(m.tests).flatMap(([id, t]) => t.touched.map((f) => `${f}\t${id}`)).sort(),
    fromFiles: Object.entries(m.files).flatMap(([f, ids]) => ids.map((id) => `${f}\t${id}`)).sort(),
  });
  const { fromTests, fromFiles } = pairs(map);
  if (JSON.stringify(fromTests) !== JSON.stringify(fromFiles)) throw new Error(`${file} is damaged: its file index doesn't match its tests.`);
  return map;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** The repository as host/owner/name, never with credentials. */
export function repositoryName(remote: string): string {
  const scp = /^[^@/]+@([^:/]+):(.+)$/.exec(remote);
  let name: string;
  if (scp) name = `${scp[1]}/${scp[2]}`;
  else {
    try {
      const url = new URL(remote);
      name = `${url.host}${url.pathname}`;
    } catch {
      name = remote;
    }
  }
  return name.replace(/\.git$/, '').replace(/\/+$/, '');
}

/** The top of the git working tree, or null outside one. */
export function gitRoot(cwd: string): string | null {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}

/** The commit, dirtiness and repository of the working directory, as far as git knows them. */
export function gitState(cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const commit = git(cwd, ['rev-parse', 'HEAD']);
  const status = commit ? git(cwd, ['status', '--porcelain']) : null;
  const remote = git(cwd, ['remote', 'get-url', 'origin']);
  return {
    commit,
    dirty: status === null ? null : status.length > 0,
    repository: env.GITHUB_REPOSITORY ? `github.com/${env.GITHUB_REPOSITORY}` : remote ? repositoryName(remote) : null,
  };
}

export function collectorVersion(): string {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}
