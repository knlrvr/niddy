// Where a changed file outside the project sits in a monorepo, and whether the project's tests can
// reach it. Every package.json git knows marks a package. A file outside the project is in one of:
//
// - a dependency: a package the project depends on by name, directly or through other packages.
//   Its code can run in the tests, on the server or in the build, none of which the map sees, so
//   a change to it the map doesn't know runs everything. niddy itself is one, in niddy's own repo.
// - a reached package: one the project doesn't depend on, but whose files the map knows, that a
//   project file imports by path, or that the project's code or package.json names (a webServer
//   command that starts it, say). Its files go through the usual rules.
// - shared: outside every package but the ones that contain the project, such as the repo root's
//   CI workflow or scripts. The usual rules apply, and with nothing importing it, everything runs.
// - unrelated: a package none of that reaches. A change there adds no tests.
//
// A file in packages nested in one another counts by the outermost one that isn't the project's
// or an ancestor's: a fixture package inside a dependency is still part of the dependency.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type WorkspacePackage = {
  /** Its directory relative to the project, such as ../shop or ../../packages/ui. */
  dir: string;
  /** Its directory from the top of the repository, such as apps/shop. */
  repoDir: string;
  name: string | null;
  /** The names in its dependencies, devDependencies, peerDependencies and optionalDependencies. */
  deps: string[];
};

export type PackageScope =
  | { kind: 'project' | 'shared' }
  | { kind: 'dependency'; package: WorkspacePackage; via: string[] }
  | { kind: 'reached'; package: WorkspacePackage; why: string }
  | { kind: 'unrelated'; package: WorkspacePackage };

export type WorkspaceEvidence = {
  /** The map's file paths, relative to the project. */
  mapFiles: readonly string[];
  /** Files outside the project that a project file imports by path. */
  importTargets: readonly string[];
  /** True if the project's code (comments left out) or package.json names `needle` as a word. */
  mentions: (needle: string) => boolean;
};

const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** A package.json's name and dependency names, or null if it isn't JSON. */
function readPackage(text: string): { name: string | null; deps: string[] } | null {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const deps = DEP_FIELDS.flatMap((f) => Object.keys((json[f] as Record<string, unknown> | undefined) ?? {}));
    return { name: typeof json.name === 'string' ? json.name : null, deps: [...new Set(deps)] };
  } catch {
    return null;
  }
}

const within = (file: string, dir: string) => dir === '.' || file.startsWith(`${dir}/`);
/** True for the project's own directory and the ones above it: ., .., ../.. and so on. */
const isProjectOrAbove = (dir: string) => dir === '.' || dir.split('/').every((s) => s === '..');

export class Workspace {
  readonly packages: WorkspacePackage[];
  /** By name: the packages the project depends on, with the chain of packages that leads there. */
  private dependencies = new Map<string, string[]>();
  private evidence: WorkspaceEvidence;
  /** True if the map knows files in the project itself, so the app under test is the project. */
  private mapsProject: boolean;

  /** `packages` are the repo's package.json files: their path relative to the project, the same from the top, and text. */
  constructor(packages: { path: string; repoPath: string; text: string }[], evidence: WorkspaceEvidence) {
    this.evidence = evidence;
    this.packages = [];
    for (const p of packages) {
      const read = readPackage(p.text);
      if (!read) continue;
      this.packages.push({ dir: path.posix.dirname(p.path), repoDir: path.posix.dirname(p.repoPath), ...read });
    }
    // Sorted outermost first.
    this.packages.sort((a, b) => a.dir.split('/').length - b.dir.split('/').length || a.dir.localeCompare(b.dir));
    this.mapsProject = evidence.mapFiles.some((f) => !f.startsWith('../'));

    // The project's dependencies come from its own package.json, or else the nearest one above it.
    const ups = (dir: string) => (dir === '.' ? 0 : dir.split('/').length);
    const own = this.packages.filter((p) => isProjectOrAbove(p.dir)).sort((a, b) => ups(a.dir) - ups(b.dir))[0];
    const byName = new Map(this.packages.filter((p) => p.name).map((p) => [p.name!, p]));
    const queue: [string, string[]][] = (own?.deps ?? []).map((d) => [d, []]);
    while (queue.length) {
      const [name, via] = queue.shift()!;
      const pkg = byName.get(name);
      if (!pkg || this.dependencies.has(name) || pkg === own) continue;
      this.dependencies.set(name, via);
      for (const d of pkg.deps) queue.push([d, [...via, name]]);
    }
  }

  /** Where a project path sits: in the project, a dependency, a reached package, shared, or unrelated. */
  scope(file: string): PackageScope {
    if (!file.startsWith('../')) return { kind: 'project' };
    const pkg = this.packages.find((p) => !isProjectOrAbove(p.dir) && within(file, p.dir));
    if (!pkg) return { kind: 'shared' };
    // A nested package inside a dependency counts as the dependency, so look at every enclosing one.
    for (const p of this.packages) {
      if (isProjectOrAbove(p.dir) || !within(file, p.dir) || !p.name) continue;
      const via = this.dependencies.get(p.name);
      if (via) return { kind: 'dependency', package: p, via };
    }
    const why = this.reachedBecause(pkg);
    if (why) return { kind: 'reached', package: pkg, why };
    return { kind: 'unrelated', package: pkg };
  }

  private reachedBecause(pkg: WorkspacePackage): string | null {
    // A map with no file of the project's own may be testing an app somewhere else.
    if (!this.mapsProject) return "the map knows no file in the project itself, so the app under test may be elsewhere";
    if (this.evidence.mapFiles.some((f) => within(f, pkg.dir))) return 'the map knows files in it';
    const imported = this.evidence.importTargets.find((f) => within(f, pkg.dir));
    if (imported) return `the project imports ${imported}`;
    const named = [pkg.name, pkg.repoDir, pkg.dir].find((n) => n && this.evidence.mentions(n));
    if (named) return `the project's code names ${named}`;
    return null;
  }
}

/** A word-bounded match for a package name or a path in code. */
export function mentionsIn(code: string, needle: string): boolean {
  const escaped = needle.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp(`(?<![\\w@./-])${escaped}(?![\\w-])`).test(code);
}

/** Reads every package.json git knows in the repository (tracked, or untracked and not ignored). */
export function scanWorkspace(projectDir: string, evidence: WorkspaceEvidence): Workspace {
  const cwd = fs.realpathSync(path.resolve(projectDir));
  const top = fs.realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim());
  const listed = execFileSync('git', ['-C', top, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'package.json', '**/package.json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const packages: { path: string; repoPath: string; text: string }[] = [];
  for (const repoPath of new Set(listed.split('\0').filter(Boolean))) {
    const full = path.join(top, repoPath);
    if (!fs.existsSync(full)) continue;
    packages.push({ path: path.relative(cwd, full).split(path.sep).join('/'), repoPath, text: fs.readFileSync(full, 'utf8') });
  }
  return new Workspace(packages, evidence);
}
