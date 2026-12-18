// Is the version in package.json on npm already? publish.yml asks before it stages a release.
//
//   node scripts/release-state.mjs
//
// Writes state=published or state=unpublished to $GITHUB_OUTPUT. Exit 2 when the registry gives no
// usable answer: that must never read as "not published yet".
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function releaseState(status, body, version) {
  if (status === 404) return 'unpublished'; // the package itself is new
  if (status !== 200) throw new Error(`the npm registry answered ${status}`);
  if (typeof body?.versions !== 'object' || body.versions === null) {
    throw new Error('the npm registry answered without a list of versions');
  }
  return Object.hasOwn(body.versions, version) ? 'published' : 'unpublished';
}

async function main() {
  const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, {
    signal: AbortSignal.timeout(30_000),
  });
  const body = response.status === 200 ? await response.json() : null;
  const state = releaseState(response.status, body, version);
  console.log(`${name}@${version}: ${state}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${state}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`release-state: ${error.message}`);
    process.exitCode = 2;
  });
}
