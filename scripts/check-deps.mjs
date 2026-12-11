// Read-only check that node_modules matches package-lock.json. A fast-forward moves the
// lockfile and installs nothing, so after a pull the tools can run on an old tree. This names
// the problem and the fix (`npm ci`); it never installs anything itself.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const lockPath = join(root, 'package-lock.json');

if (!existsSync(lockPath)) {
  console.error('deps:check: no package-lock.json.');
  process.exit(1);
}

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const missing = [];
const different = [];

for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  // The root project, and links to local folders, have no installed copy to compare.
  if (path === '' || entry.link) continue;
  const manifest = join(root, path, 'package.json');
  if (!existsSync(manifest)) {
    // Optional packages for another platform (an esbuild binary, fsevents) are never installed.
    if (!entry.optional) missing.push(path);
    continue;
  }
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (version !== entry.version) different.push(`${path} (${version}, lockfile ${entry.version})`);
}

if (missing.length === 0 && different.length === 0) {
  console.log('deps:check: node_modules matches package-lock.json.');
  process.exit(0);
}

const show = (list) =>
  [...list.slice(0, 10), ...(list.length > 10 ? [`…and ${list.length - 10} more`] : [])]
    .map((item) => `  ${item}`)
    .join('\n');
console.error('deps:check: node_modules does not match package-lock.json.');
if (different.length > 0) {
  console.error(`${different.length} at a different version:\n${show(different)}`);
}
if (missing.length > 0) {
  console.error(`${missing.length} missing:\n${show(missing)}`);
}
console.error('Run `npm ci` to install what the lockfile records.');
process.exit(1);
