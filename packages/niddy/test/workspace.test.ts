import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mentionsIn, scanWorkspace, Workspace, type WorkspaceEvidence } from '../src/workspace.ts';

const dirs: string[] = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

// A monorepo seen from apps/web: web depends on @acme/ui, which depends on @acme/tokens. The admin
// app and the docs site are unrelated, and api is a server web starts by path.
const pkg = (repoPath: string, name: string | null, deps: Record<string, string> = {}, devDeps: Record<string, string> = {}) => ({
  repoPath,
  path: path.posix.relative('apps/web', repoPath),
  text: JSON.stringify({ ...(name ? { name } : {}), dependencies: deps, devDependencies: devDeps }),
});
const packages = [
  pkg('package.json', 'acme', {}, { typescript: '*' }),
  pkg('apps/web/package.json', '@acme/web', { '@acme/ui': '*', react: '*' }, { niddy: '*' }),
  pkg('packages/ui/package.json', '@acme/ui', { '@acme/tokens': 'workspace:*' }),
  pkg('packages/ui/test/fixture/package.json', 'ui-fixture'),
  pkg('packages/tokens/package.json', '@acme/tokens'),
  pkg('packages/niddy/package.json', 'niddy'),
  pkg('apps/admin/package.json', '@acme/admin', { '@acme/ui': '*' }),
  pkg('apps/docs/package.json', '@acme/docs'),
  pkg('apps/api/package.json', '@acme/api'),
  pkg('apps/reports/package.json', '@acme/reports'),
];
const evidence = (over: Partial<WorkspaceEvidence> = {}): WorkspaceEvidence => ({
  mapFiles: ['src/main.tsx', '../reports/src/chart.tsx'],
  importTargets: ['../docs/src/content.ts'],
  mentions: (n) => n === '../api',
  ...over,
});
const kindOf = (ws: Workspace, file: string) => ws.scope(file).kind;

describe('Workspace', () => {
  const ws = new Workspace(packages, evidence());

  test('files inside the project are the project, and files outside every other package are shared', () => {
    assert.equal(kindOf(ws, 'src/main.tsx'), 'project');
    assert.equal(kindOf(ws, '../../.github/workflows/ci.yml'), 'shared');
    assert.equal(kindOf(ws, '../../scripts/release.mjs'), 'shared');
    assert.equal(kindOf(ws, '../../package-lock.json'), 'shared');
  });

  test('a package the project depends on, directly or through another, is a dependency, with the chain', () => {
    assert.deepEqual(ws.scope('../../packages/ui/src/button.tsx'), { kind: 'dependency', package: ws.packages.find((p) => p.name === '@acme/ui'), via: [] });
    const tokens = ws.scope('../../packages/tokens/colors.ts');
    assert.equal(tokens.kind, 'dependency');
    assert.deepEqual(tokens.kind === 'dependency' && tokens.via, ['@acme/ui']);
    assert.equal(kindOf(ws, '../../packages/niddy/src/select.ts'), 'dependency', 'a devDependency counts');
  });

  test('a package nested in a dependency counts as the dependency', () => {
    assert.equal(kindOf(ws, '../../packages/ui/test/fixture/index.js'), 'dependency');
  });

  test('a package the map knows files in, that the project imports by path, or that its code names, is reached', () => {
    assert.deepEqual(ws.scope('../reports/src/table.tsx'), { kind: 'reached', package: ws.packages.find((p) => p.name === '@acme/reports'), why: 'the map knows files in it' });
    assert.equal(ws.scope('../docs/src/other.ts').kind === 'reached' && (ws.scope('../docs/src/other.ts') as { why: string }).why, 'the project imports ../docs/src/content.ts');
    assert.equal((ws.scope('../api/server.ts') as { why: string }).why, "the project's code names ../api");
  });

  test('another package nothing reaches is unrelated, even one that depends on the same packages', () => {
    assert.equal(kindOf(ws, '../admin/src/page.tsx'), 'unrelated');
    assert.equal(kindOf(ws, '../admin/package.json'), 'unrelated');
  });

  test('with no file of the project in the map, the app under test may be elsewhere, so nothing is unrelated', () => {
    const elsewhere = new Workspace(packages, evidence({ mapFiles: ['../admin/src/page.tsx'] }));
    assert.equal(kindOf(elsewhere, '../docs/src/page.tsx'), 'reached');
    assert.equal(kindOf(elsewhere, '../../packages/ui/src/button.tsx'), 'dependency');
  });

  test('a project with no package.json of its own takes its dependencies from the nearest one above', () => {
    const own = packages.filter((p) => p.repoPath !== 'apps/web/package.json');
    const root = { ...pkg('apps/package.json', 'apps', { '@acme/tokens': '*' }) };
    const ws2 = new Workspace([...own, root], evidence());
    assert.equal(kindOf(ws2, '../../packages/tokens/colors.ts'), 'dependency');
    assert.equal(kindOf(ws2, '../../packages/ui/src/button.tsx'), 'unrelated');
  });

  test('a package.json that is not JSON marks no package', () => {
    const ws2 = new Workspace([...packages, { path: '../broken/package.json', repoPath: 'apps/broken/package.json', text: '{' }], evidence());
    assert.equal(kindOf(ws2, '../broken/index.ts'), 'shared');
  });
});

test('mentionsIn matches whole names and paths', () => {
  assert.ok(mentionsIn("run('npm start -w @acme/web')", '@acme/web'));
  assert.ok(mentionsIn('see apps/shop/scripts', 'apps/shop'));
  assert.ok(!mentionsIn('see apps/shopfront', 'apps/shop'));
  assert.ok(!mentionsIn('@acme/web-old', '@acme/web'));
  assert.ok(!mentionsIn('apps/web/apps/shop2', 'apps/shop'));
  assert.ok(!mentionsIn('my-shop', 'shop'));
});

test('scanWorkspace reads every package.json git knows, from the project', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-workspace-'));
  dirs.push(repo);
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  execFileSync('git', ['init', '-q'], { cwd: repo });
  write('.gitignore', 'node_modules/\n');
  write('package.json', JSON.stringify({ name: 'root', workspaces: ['apps/*', 'packages/*'] }));
  write('apps/web/package.json', JSON.stringify({ name: 'web', dependencies: { ui: '*' } }));
  write('packages/ui/package.json', JSON.stringify({ name: 'ui' }));
  write('apps/admin/package.json', JSON.stringify({ name: 'admin' }));
  write('apps/web/node_modules/ui/package.json', JSON.stringify({ name: 'ui' }));
  execFileSync('git', ['add', 'package.json', 'apps/web/package.json'], { cwd: repo });

  const ws = scanWorkspace(path.join(repo, 'apps', 'web'), evidence({ importTargets: [], mentions: () => false }));
  assert.deepEqual(ws.packages.map((p) => `${p.dir} ${p.repoDir} ${p.name}`), ['. apps/web web', '../.. . root', '../admin apps/admin admin', '../../packages/ui packages/ui ui']);
  assert.equal(kindOf(ws, '../../packages/ui/index.ts'), 'dependency');
  assert.equal(kindOf(ws, '../admin/index.ts'), 'unrelated');
});
