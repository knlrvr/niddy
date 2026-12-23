// Pins every package in the repository to one @playwright/test, by default the oldest niddy
// supports (its peer dependency range), so CI can run the suites at the floor. The apps ask for
// ^1.66 and Next.js pulls in its own copy, so each app's devDependency, the root's and an override
// all have to name the version, or two Playwrights end up in one run.
//
//   node scripts/pin-playwright.mjs [<version>]
//   npm install
//
// It edits package.json files in place; check them out again to undo.

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(path.join(root, file), `${JSON.stringify(value, null, 2)}\n`);

const floor = readJson('packages/niddy/package.json').peerDependencies['@playwright/test'].replace(/^>=\s*/, '');
const version = process.argv[2] ?? floor;

const rootPkg = readJson('package.json');
rootPkg.devDependencies = { ...rootPkg.devDependencies, '@playwright/test': version };
rootPkg.overrides = { ...rootPkg.overrides, '@playwright/test': version };
writeJson('package.json', rootPkg);

const apps = fs.readdirSync(path.join(root, 'apps')).filter((a) => fs.existsSync(path.join(root, 'apps', a, 'package.json')));
for (const app of apps) {
  const file = `apps/${app}/package.json`;
  const pkg = readJson(file);
  if (pkg.devDependencies?.['@playwright/test']) {
    pkg.devDependencies['@playwright/test'] = version;
    writeJson(file, pkg);
  }
}
console.log(`Pinned @playwright/test to ${version} in package.json and ${apps.join(', ')}. Run npm install next.`);
