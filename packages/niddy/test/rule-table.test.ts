// One test per row of the design doc's selection table, through selectTests.
//
//   | Change                                              | What runs                                 |
//   | --------------------------------------------------- | ----------------------------------------- |
//   | Source file in the map                              | Every test that touched it                |
//   | Test file or test helper                            | That test, plus tests that import it      |
//   | Deleted source file                                 | Every test that touched it on main        |
//   | New file not in the map                             | Its importers' tests; everything if none  |
//   | CSS module                                          | Tests that touched the importing component|
//   | Global CSS, public assets, dependencies, lockfile,  | Everything                                |
//   | build/env/framework config                          |                                           |
//   | Server or API code                                  | Everything                                |
//   | Docs and markdown                                   | Nothing extra                             |

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChangedFile } from '../src/changed-files.ts';
import { defaults } from '../src/config.ts';
import { buildMap, type RunRecord } from '../src/coverage-map.ts';
import { selectTests, type SelectOptions } from '../src/select.ts';

const rec = (id: string, file: string, touched: string[]): RunRecord => ({
  schema: 5,
  test: { id, file, titlePath: [id], project: 'chromium', tags: [] },
  attempt: { retry: 0, status: 'passed', durationMs: 1 },
  incomplete: false,
  touched,
});
// A Next.js app: a client component, a server action module the browser loads a stub of, and a
// client page.
const map = buildMap(
  [
    rec('adds', 'tests/cart.spec.ts', ['src/components/cart.tsx', 'src/lib/money.ts', 'src/app/cart/page.tsx']),
    rec('pays', 'tests/checkout.spec.ts', ['src/components/checkout.tsx', 'src/lib/money.ts', 'src/app/actions.ts']),
  ],
  { commit: 'c', dirty: false, repository: null, run: 'snapshot', collectorVersion: '0', lockfile: null, build: null },
);

const change = (status: ChangedFile['status'], p: string, repoPath = p): ChangedFile => ({ status, path: p, repoPath });
const select = (changes: ChangedFile[], options: SelectOptions = {}, config = defaults) => selectTests(map, changes, config, options);
const rules = (changes: ChangedFile[], options: SelectOptions = {}, config = defaults) => select(changes, options, config).runAll.map((r) => r.rule);

describe("the design doc's selection table", () => {
  test('a source file in the map runs every test that touched it', () => {
    const s = select([change('modified', 'src/lib/money.ts')]);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(s.tests.map((t) => t.id), ['adds', 'pays']);
  });

  test('a test file runs whole, and a test helper runs every spec that imports it', () => {
    assert.deepEqual(select([change('modified', 'tests/cart.spec.ts')]).files.map((f) => f.file), ['tests/cart.spec.ts']);
    const importersOf = (p: string) => (p === 'tests/helpers.ts' ? ['tests/cart.spec.ts', 'tests/checkout.spec.ts'] : []);
    const s = select([change('modified', 'tests/helpers.ts')], { importersOf });
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(s.files, [
      { file: 'tests/cart.spec.ts', reasons: ['it imports tests/helpers.ts (modified)'] },
      { file: 'tests/checkout.spec.ts', reasons: ['it imports tests/helpers.ts (modified)'] },
    ]);
  });

  test('a deleted source file runs every test that touched it on main', () => {
    assert.deepEqual(select([change('deleted', 'src/components/checkout.tsx')]).tests.map((t) => t.id), ['pays']);
  });

  test("a new file not in the map runs its importers' tests, and everything if nothing imports it", () => {
    const importersOf = (p: string) => (p === 'src/lib/coupon.ts' ? ['src/components/checkout.tsx'] : []);
    const s = select([change('added', 'src/lib/coupon.ts')], { importersOf });
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(s.tests.map((t) => t.id), ['pays']);
    assert.deepEqual(s.tests[0].reasons, ['touched src/components/checkout.tsx, which imports src/lib/coupon.ts (added)']);
    assert.deepEqual(rules([change('added', 'src/lib/orphan.ts')], { importersOf }), ['not-in-map']);
  });

  test('a CSS module runs the tests that touched the component importing it, and is not global CSS', () => {
    const importersOf = (p: string) => (p === 'src/components/cart.module.css' ? ['src/components/cart.tsx'] : []);
    assert.deepEqual(select([change('modified', 'src/components/cart.module.css')], { importersOf }).tests.map((t) => t.id), ['adds']);
  });

  describe('global CSS, public assets, dependencies, the lockfile, and build, env or framework config run everything', () => {
    for (const [rule, files] of [
      ['global-css', ['src/app/globals.css', 'styles/theme.scss', 'src/reset.less']],
      ['public-assets', ['public/robots.txt', 'public/fonts/inter.woff2', 'static/favicon.png', 'src/assets/logo.svg']],
      ['dependencies', ['package.json', '../../package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '../../.nvmrc', '../../pnpm-workspace.yaml']],
      ['build-config', ['next.config.ts', 'vite.config.mjs', 'tsconfig.json', 'postcss.config.js', 'playwright.config.ts', 'niddy.config.ts']],
      ['env', ['.env', '.env.production', '.env.local']],
    ] as const) {
      test(rule, () => {
        for (const file of files) {
          const s = select([change('modified', file)]);
          assert.deepEqual(s.runAll.map((r) => r.rule), [rule], file);
          assert.match(s.runAll[0].reason, new RegExp(`^${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(modified\\): `));
        }
      });
    }
  });

  describe('server or API code runs everything', () => {
    test('by where it lives', () => {
      for (const file of [
        'src/app/api/login/route.ts',
        'app/products/route.ts',
        'pages/api/hello.ts',
        'api/cron.ts',
        'src/middleware.ts',
        'instrumentation.ts',
        'server/db.ts',
        'src/server/queries.ts',
        'app/routes/cart.server.ts',
        'src/routes/cart/+page.server.ts',
        'src/routes/api/+server.ts',
      ]) {
        assert.deepEqual(rules([change('modified', file)]), ['server-code'], file);
      }
    });

    test("by what's in it, even when the map knows the file", () => {
      const text: Record<string, string> = {
        'src/app/actions.ts': "// Server actions\n'use server';\nexport async function pay() {}\n",
        'src/lib/session.ts': "import 'server-only';\nexport const secret = 1;\n",
        'pages/cart.tsx': 'export async function getServerSideProps() { return { props: {} }; }\n',
        'src/lib/money.ts': "export const note = 'use server';\n",
      };
      const read = (p: string) => text[p] ?? null;
      assert.deepEqual(rules([change('modified', 'src/app/actions.ts')], { read }), ['server-code'], 'in the map, but a server action');
      assert.deepEqual(rules([change('modified', 'src/lib/session.ts')], { read }), ['server-code']);
      assert.deepEqual(rules([change('modified', 'pages/cart.tsx')], { read }), ['server-code']);
      assert.deepEqual(rules([change('modified', 'src/lib/money.ts')], { read }), [], "'use server' in a string isn't the directive");
    });

    test('a Next.js app router file the map does not know is a server component; one it knows ran in the browser', () => {
      assert.deepEqual(rules([change('modified', 'src/app/account/page.tsx')]), ['server-code']);
      assert.deepEqual(rules([change('modified', 'src/app/layout.tsx')]), ['server-code']);
      assert.deepEqual(select([change('modified', 'src/app/cart/page.tsx')]).tests.map((t) => t.id), ['adds']);
    });

    test("src/api/ is a browser client, not serverless functions, and another package's app/ isn't this app's", () => {
      assert.deepEqual(rules([change('modified', 'src/api/client.ts')]), ['not-in-map']);
      assert.deepEqual(rules([change('modified', '../admin/app/api/route.ts')]), ['not-in-map']);
    });
  });

  test('docs and Markdown add nothing', () => {
    const s = select([change('modified', 'README.md'), change('added', 'docs/guide.md')]);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(s.tests, []);
    assert.equal(s.ignored.length, 2);
  });
});

describe('safety rules beyond the table', () => {
  test("the config's runEverything globs run everything, matched from the repo root", () => {
    const config = { ...defaults, runEverything: ['apps/shop/src/theme/**'] };
    const s = select([change('modified', 'src/theme/colors.ts', 'apps/shop/src/theme/colors.ts')], {}, config);
    assert.deepEqual(s.runAll, [{ rule: 'config', reason: `src/theme/colors.ts (modified): matches "apps/shop/src/theme/**" in the config's runEverything` }]);
  });

  test('a rule fires for a file the map knows, and for a deleted or renamed file by either name', () => {
    assert.deepEqual(rules([change('deleted', 'src/app/globals.css')]), ['global-css']);
    assert.deepEqual(rules([{ ...change('renamed', 'src/lib/env.ts'), oldPath: '.env.local', oldRepoPath: '.env.local' }]), ['env']);
    const config = { ...defaults, runEverything: ['src/lib/**'] };
    assert.deepEqual(rules([change('modified', 'src/lib/money.ts')], {}, config), ['config']);
  });

  test('every change that forces everything is listed, each with its rule', () => {
    assert.deepEqual(rules([change('modified', 'package.json'), change('modified', 'src/app/globals.css'), change('added', 'src/lib/new.ts')]), [
      'dependencies',
      'global-css',
      'not-in-map',
    ]);
  });
});

describe('linking a file the map does not know through its importers', () => {
  // src/lib/types.ts (type-only) <- src/lib/format.ts (not in map) <- src/lib/money.ts (in map)
  const graph: Record<string, string[]> = {
    'src/lib/types.ts': ['src/lib/format.ts'],
    'src/lib/format.ts': ['src/lib/money.ts'],
    'src/lib/shared.ts': ['src/components/cart.tsx', 'src/app/account/page.tsx'],
    'src/lib/dead-end.ts': ['src/lib/unused.ts'],
    'src/lib/fixtures.ts': ['tests/cart.spec.ts', 'src/components/cart.tsx'],
    'src/lib/cycle-a.ts': ['src/lib/cycle-b.ts'],
    'src/lib/cycle-b.ts': ['src/lib/cycle-a.ts', 'src/components/checkout.tsx'],
  };
  const importersOf = (p: string) => graph[p] ?? [];

  test('a type-only file links through a chain of importers the map does not know, and says which', () => {
    const s = select([change('modified', 'src/lib/types.ts')], { importersOf });
    assert.deepEqual(s.tests.map((t) => t.id), ['adds', 'pays']);
    assert.deepEqual(s.tests[0].reasons, ['touched src/lib/money.ts, which imports src/lib/types.ts (modified) through src/lib/format.ts']);
  });

  test('every chain must reach the map: one ending at a server component runs everything by its rule', () => {
    const s = select([change('modified', 'src/lib/shared.ts')], { importersOf });
    assert.deepEqual(s.runAll.map((r) => r.rule), ['server-code']);
    assert.match(s.runAll[0].reason, /^src\/lib\/shared\.ts \(modified\) is imported by src\/app\/account\/page\.tsx: an app router file/);
  });

  test('a chain ending at a file no test ran runs everything, naming it', () => {
    assert.deepEqual(select([change('added', 'src/lib/dead-end.ts')], { importersOf }).runAll, [
      { rule: 'not-in-map', reason: 'src/lib/dead-end.ts (added) is imported by src/lib/unused.ts, which no test ran and nothing imports' },
    ]);
  });

  test('a test file that imports it runs whole', () => {
    const s = select([change('modified', 'src/lib/fixtures.ts')], { importersOf });
    assert.deepEqual(s.files, [{ file: 'tests/cart.spec.ts', reasons: ['it imports src/lib/fixtures.ts (modified)'] }]);
    assert.deepEqual(s.tests.map((t) => t.id), ['adds']);
  });

  test('import cycles end', () => {
    assert.deepEqual(select([change('modified', 'src/lib/cycle-a.ts')], { importersOf }).tests.map((t) => t.id), ['pays']);
  });

  test('a deleted file the map does not know runs everything: its old importers are gone from the scan', () => {
    assert.deepEqual(rules([change('deleted', 'src/lib/types.ts')], { importersOf }), ['not-in-map']);
  });

  test('a renamed file is followed from its new path', () => {
    const renamed = { ...change('renamed', 'src/lib/format.ts'), oldPath: 'src/lib/fmt.ts', oldRepoPath: 'src/lib/fmt.ts' };
    assert.deepEqual(select([renamed], { importersOf }).tests.map((t) => t.id), ['adds', 'pays']);
  });
});

describe('test helpers', () => {
  // tests/fixtures/products.json <- tests/helpers/data.ts <- tests/helpers/cart.ts <- tests/cart.spec.ts
  //                                                       <- tests/checkout.spec.ts
  // tests/helpers/auth.ts <- tests/auth.setup.ts (a setup project's file, in the map)
  //                       <- playwright.config.ts
  const graph: Record<string, string[]> = {
    'tests/fixtures/products.json': ['tests/helpers/data.ts'],
    'tests/helpers/data.ts': ['tests/helpers/cart.ts', 'tests/checkout.spec.ts'],
    'tests/helpers/cart.ts': ['tests/cart.spec.ts'],
    'tests/helpers/session.ts': ['tests/auth.setup.ts'],
    'tests/helpers/auth.ts': ['tests/auth.setup.ts', 'playwright.config.ts'],
    'tests/helpers/unused.ts': [],
  };
  const importersOf = (p: string) => graph[p] ?? [];
  const setupMap = buildMap([...Object.entries(map.tests).map(([id, t]) => rec(id, t.file, t.touched)), rec('sign in', 'tests/auth.setup.ts', ['src/app/actions.ts'])], map.meta);

  test('a helper selects the specs that import it through other helpers, saying through which', () => {
    const s = select([change('modified', 'tests/helpers/data.ts')], { importersOf });
    assert.deepEqual(s.files, [
      { file: 'tests/cart.spec.ts', reasons: ['it imports tests/helpers/data.ts (modified) through tests/helpers/cart.ts'] },
      { file: 'tests/checkout.spec.ts', reasons: ['it imports tests/helpers/data.ts (modified)'] },
    ]);
  });

  test('test data a helper imports links the same way', () => {
    assert.deepEqual(select([change('modified', 'tests/fixtures/products.json')], { importersOf }).files.map((f) => f.file), ['tests/cart.spec.ts', 'tests/checkout.spec.ts']);
  });

  test("a setup project's file counts as a test file when the map has its tests", () => {
    assert.deepEqual(selectTests(setupMap, [change('modified', 'tests/helpers/session.ts')], defaults, { importersOf }).files.map((f) => f.file), ['tests/auth.setup.ts']);
  });

  test('a helper the Playwright config imports runs everything, by the build-config rule', () => {
    assert.deepEqual(selectTests(setupMap, [change('modified', 'tests/helpers/auth.ts')], defaults, { importersOf }).runAll.map((r) => r.rule), ['build-config']);
  });

  test('a helper nothing imports runs everything', () => {
    assert.deepEqual(rules([change('modified', 'tests/helpers/unused.ts')], { importersOf }), ['not-in-map']);
  });
});
