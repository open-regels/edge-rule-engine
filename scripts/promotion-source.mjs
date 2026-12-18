// Only acc is promoted to main: a pull request into main must come from acc in this repository.
// main holds what is released, so there must be no other way in.
//
// Run by the required check promotion-source in .github/workflows/promotion-source.yml. It reads the branch names
// from the environment: they are chosen by whoever opens the pull request.
import { pathToFileURL } from 'node:url';

/** Whether a pull request from `head` in `headRepo` may go into `base`. */
export function allowed({ base, head, headRepo, repo }) {
  if (base !== 'main') return true;
  return head === 'acc' && headRepo === repo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { BASE_REF = '', HEAD_REF = '', HEAD_REPO = '', GITHUB_REPOSITORY } = process.env;
  if (!GITHUB_REPOSITORY) {
    console.error('promotion-source: GITHUB_REPOSITORY is not set.');
    process.exitCode = 2;
  } else if (
    allowed({ base: BASE_REF, head: HEAD_REF, headRepo: HEAD_REPO, repo: GITHUB_REPOSITORY })
  ) {
    console.log('promotion-source: allowed.');
  } else {
    console.error(
      `::error::main takes promotions from acc in ${GITHUB_REPOSITORY} only. ` +
        'Open this pull request against acc instead.'
    );
    process.exitCode = 1;
  }
}
