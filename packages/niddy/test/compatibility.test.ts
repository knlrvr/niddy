// Unit tests for map compatibility: each thing a map was built against, matching and not, and
// what can be known about a project before its tests run.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDifferences, mapMismatches, stateBeforeRun } from '../src/compatibility.ts';
import type { MapMeta } from '../src/coverage-map.ts';
import { fingerprintBuild, hashLockfile } from '../src/fingerprint.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const build = (inputs: Record<string, string>) => ({ fingerprint: JSON.stringify(inputs), inputs });

const meta: MapMeta = {
  commit: 'c0ffee',
  dirty: false,
  repository: null,
  run: 'ci',
  playwrightVersion: '1.56.0',
  browserVersion: '140.0.7339.16',
  collectorVersion: '0.1.0',
  lockfile: { path: 'package-lock.json', hash: 'aaa' },
  build: build({ 'bundler:next': '15.5.0', 'env:API_URL': 'h1', 'file:next.config.ts': 'h2' }),
  sourceMapIdentity: ['named turbopack://[project]'],
};

const same = {
  build: meta.build,
  lockfile: meta.lockfile,
  collectorVersion: meta.collectorVersion,
  playwrightVersion: meta.playwrightVersion,
  browserVersion: meta.browserVersion,
  sourceMapIdentity: meta.sourceMapIdentity,
};

const rules = (current: Parameters<typeof mapMismatches>[1], m: MapMeta = meta) => mapMismatches(m, current).map((r) => r.rule);

describe('mapMismatches', () => {
  test('nothing differs when everything matches, or when nothing is compared', () => {
    assert.deepEqual(mapMismatches(meta, same), []);
    assert.deepEqual(mapMismatches(meta, {}), []);
  });

  test('a build input that changed is named, with bundler versions shown', () => {
    const current = build({ 'bundler:next': '15.6.0', 'env:API_URL': 'h9', 'file:next.config.ts': 'h2', 'file:.env': 'h3' });
    const [reason] = mapMismatches(meta, { build: current });
    assert.equal(reason.rule, 'map-build');
    assert.equal(
      reason.reason,
      "The build doesn't match the one the map ran against: next went from 15.5.0 to 15.6.0, the API_URL environment variable changed, .env is a new input",
    );
    assert.deepEqual(buildDifferences(build({ 'file:vite.config.ts': 'h', 'package.json#scripts.build': 'b' }), build({ 'package.json#scripts.build': 'c' })), [
      'vite.config.ts is no longer an input',
      'the build script in package.json changed',
    ]);
  });

  test('a map without a build fingerprint never matches', () => {
    assert.deepEqual(rules({ build: meta.build }, { ...meta, build: null }), ['map-build']);
  });

  test('the lockfile must be the same file with the same hash', () => {
    assert.deepEqual(rules({ lockfile: { path: 'package-lock.json', hash: 'bbb' } }), ['map-lockfile']);
    assert.match(mapMismatches(meta, { lockfile: { path: 'pnpm-lock.yaml', hash: 'aaa' } })[0].reason, /recorded with package-lock\.json, and the lockfile is now pnpm-lock\.yaml/);
    assert.match(mapMismatches(meta, { lockfile: null })[0].reason, /there's no lockfile now/);
    assert.match(mapMismatches({ ...meta, lockfile: null }, { lockfile: meta.lockfile })[0].reason, /recorded without a lockfile/);
    assert.deepEqual(rules({ lockfile: null }, { ...meta, lockfile: null }), []);
  });

  test('the collector, Playwright and browser versions must match, and an unknown one never does', () => {
    assert.deepEqual(rules({ collectorVersion: '0.2.0' }), ['map-collector']);
    assert.deepEqual(rules({ playwrightVersion: '1.57.0' }), ['map-playwright']);
    assert.equal(mapMismatches(meta, { playwrightVersion: '1.57.0' })[0].reason, 'Playwright 1.56.0 recorded the map, and Playwright 1.57.0 is installed');
    assert.deepEqual(rules({ playwrightVersion: null }), ['map-playwright']);
    assert.deepEqual(rules({ playwrightVersion: '1.56.0' }, { ...meta, playwrightVersion: null }), ['map-playwright']);
    assert.deepEqual(rules({ browserVersion: '141.0.7390.0' }), ['map-browser']);
    assert.deepEqual(rules({ browserVersion: meta.browserVersion }, { ...meta, browserVersion: null }), ['map-browser']);
  });

  test('source maps written a way the map never saw differ; fewer of the same ways are fine', () => {
    assert.deepEqual(rules({ sourceMapIdentity: [] }), []);
    assert.deepEqual(rules({ sourceMapIdentity: ['named turbopack://[project]'] }, { ...meta, sourceMapIdentity: ['beside relative', 'named turbopack://[project]'] }), []);
    const [reason] = mapMismatches(meta, { sourceMapIdentity: ['named webpack://_N_E'] });
    assert.equal(reason.reason, "This build writes its source maps differently from the map's: now named webpack://_N_E, the map had named turbopack://[project]");
    assert.deepEqual(rules({ sourceMapIdentity: null }), ['map-source-maps']);
  });

  test('every difference gets its own reason, in a fixed order', () => {
    assert.deepEqual(rules({ ...same, collectorVersion: '0.2.0', lockfile: null, sourceMapIdentity: ['inline file://'] }), [
      'map-lockfile',
      'map-collector',
      'map-source-maps',
    ]);
  });
});

describe('stateBeforeRun', () => {
  /** A project with a lockfile, a Vite config, and Playwright installed. */
  function project() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-compat-'));
    dirs.push(dir);
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };
    write('package-lock.json', '{}\n');
    write('package.json', JSON.stringify({ devDependencies: { vite: '^7.0.0' } }));
    write('node_modules/vite/package.json', '{"version":"7.0.0"}');
    write('node_modules/@playwright/test/package.json', '{"version":"1.56.0"}');
    write('vite.config.ts', 'export default {};\n');
    write('.env.production', 'API=1\n');
    return { dir, write };
  }

  test('fingerprints the build with the same extra files and environment variables the map named', () => {
    const { dir, write } = project();
    const options = { files: ['.env.production'], env: ['API_URL'], environ: { API_URL: 'https://a' } };
    const recorded: MapMeta = { ...meta, build: fingerprintBuild(dir, options), lockfile: hashLockfile(dir) };

    process.env.API_URL = 'https://a';
    try {
      const state = stateBeforeRun(dir, recorded);
      assert.equal(state.playwrightVersion, '1.56.0');
      assert.deepEqual(mapMismatches(recorded, { build: state.build, lockfile: state.lockfile }), []);

      write('.env.production', 'API=2\n');
      process.env.API_URL = 'https://b';
      const changed = mapMismatches(recorded, { build: stateBeforeRun(dir, recorded).build });
      assert.equal(changed[0].reason, "The build doesn't match the one the map ran against: the API_URL environment variable changed, .env.production changed");
    } finally {
      delete process.env.API_URL;
    }
  });
});
