// Checks the package as a consumer gets it: what is in the tarball, and whether it works once it is
// installed in an empty project outside this repository. The dependencies are the ones in
// package-lock.json: a consumer may get newer ones, but nothing here may run what nobody reviewed.
//
//   npm run check:package                  pack dist/ as it is now (run `npm run build` first)
//   npm run check:package -- <tarball>     check this tarball
//
// Exit 0 when it is sound, 1 when it is not.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const REQUIRED = [
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  ...Object.values(pkg.exports).flatMap((entry) =>
    Object.values(entry).map((path) => path.replace(/^\.\//, ''))
  ),
];

/** What is wrong with a tarball holding these paths; empty when nothing is. */
export function problems(paths) {
  const present = new Set(paths);
  return [
    ...REQUIRED.filter((path) => !present.has(path)).map((path) => `missing: ${path}`),
    ...paths.filter((path) => /\.test\./.test(path)).map((path) => `a test file: ${path}`),
    ...paths
      .filter((path) => !REQUIRED.includes(path) && !path.startsWith('dist/'))
      .map((path) => `unexpected: ${path}`),
  ];
}

/** The source maps, by path, that do not carry every source: `src/` is not in the package. */
export function withoutSources(maps) {
  return Object.entries(maps)
    .filter(([, text]) => {
      const { sources, sourcesContent } = JSON.parse(text);
      return !sources.every((_, i) => typeof sourcesContent?.[i] === 'string');
    })
    .map(([path]) => `a source map without its sources: ${path}`);
}

const nameOf = (path) => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** The version of every dependency the lockfile holds for consumers: what is not `dev`. */
export function runtimeVersions(lock) {
  return Object.fromEntries(
    Object.entries(lock.packages)
      .filter(([path, { dev }]) => path !== '' && !dev)
      .map(([path, { version }]) => [nameOf(path), version])
  );
}

/** The installed packages, besides the checked one, that are not the lockfile's. */
export function unlocked(installed, lock, self) {
  const integrities = new Set(
    Object.entries(lock.packages).map(
      ([path, { version, integrity }]) => `${nameOf(path)}@${version} ${integrity}`
    )
  );
  return Object.entries(installed.packages)
    .filter(([path]) => path !== '' && nameOf(path) !== self)
    .map(([path, { version, integrity }]) => `${nameOf(path)}@${version} ${integrity}`)
    .filter((found) => !integrities.has(found))
    .map((found) => `not in package-lock.json: ${found}`);
}

// A recorded answer of Operaton: the installed package must give the same one.
const FIXTURE = 'test/fixtures/cases/tck/0010-multi-output-U/01-001.json';

function consumer(fixture) {
  const [key] = Object.keys(fixture.expected);
  return `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
for (const name of ${JSON.stringify(
    Object.keys(pkg.exports).map((path) => pkg.name + path.slice(1))
  )}) {
  assert.ok(Object.keys(await import(name)).length > 0, name + ' exports nothing');
}
const { evaluateRest, parseDmn } = await import(${JSON.stringify(pkg.name)});
assert.deepEqual(
  evaluateRest(parseDmn(readFileSync('model.dmn', 'utf8')), ${JSON.stringify(key)}, ${JSON.stringify(fixture.variables)}),
  ${JSON.stringify(fixture.expected[key].result)}
);
`;
}

function main([given]) {
  const work = mkdtempSync(join(tmpdir(), 'check-package-'));
  try {
    let tarball = given && resolve(given);
    if (!tarball) {
      const packed = execFileSync(
        'npm',
        ['pack', '--json', '--ignore-scripts', '--pack-destination', work],
        { cwd: root, encoding: 'utf8' }
      );
      tarball = join(work, JSON.parse(packed)[0].filename);
    }
    const paths = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
      .split('\n')
      .filter((path) => path && !path.endsWith('/'))
      .map((path) => path.replace(/^package\//, ''));
    const maps = Object.fromEntries(
      paths
        .filter((path) => path.endsWith('.map'))
        .map((path) => [
          path,
          execFileSync('tar', ['-xzOf', tarball, `package/${path}`], { encoding: 'utf8' }),
        ])
    );
    const found = [...problems(paths), ...withoutSources(maps)];
    if (found.length > 0) {
      for (const problem of found) console.error(`check:package: ${problem}`);
      return 1;
    }

    const fixture = JSON.parse(readFileSync(join(root, FIXTURE), 'utf8'));
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
    writeFileSync(
      join(work, 'package.json'),
      JSON.stringify({ private: true, type: 'module', overrides: runtimeVersions(lock) })
    );
    // npm reads the cooldown from the project's own .npmrc.
    copyFileSync(join(root, '.npmrc'), join(work, '.npmrc'));
    writeFileSync(
      join(work, 'model.dmn'),
      readFileSync(join(root, 'test/fixtures/models', fixture.model))
    );
    writeFileSync(join(work, 'consumer.mjs'), consumer(fixture));
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarball], {
      cwd: work,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const installed = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8'));
    const foreign = unlocked(installed, lock, pkg.name);
    if (foreign.length > 0) {
      for (const problem of foreign) console.error(`check:package: ${problem}`);
      return 1;
    }
    execFileSync(process.execPath, ['consumer.mjs'], { cwd: work, stdio: 'inherit' });
    console.log(
      `check:package: ${paths.length} files; every entry point loads and a decision evaluates.`
    );
    return 0;
  } catch (error) {
    console.error(`check:package: ${error.message}`);
    return 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
