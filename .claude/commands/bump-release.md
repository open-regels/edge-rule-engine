# bump-release

Prepare a release, promote it, and finish it once an owner has approved it on npm. Modelled on the
command of the same name in ttl-editor, with these differences: versions are SemVer, the changelog is
`CHANGELOG.md`, a promotion publishes to npm, and there is no GitLab mirror.

**Stop and ask before every commit, push, pull request, tag and GitHub release.** One yes may cover
several steps only if the question named them. Never merge a pull request, and never approve a staged
version on npm: both are the owner's. Never bypass a hook or a required check.

## 1. What goes in

1. `gh pr list --state open`: ask which open pull requests belong in this release. The owner merges
   them before any version is edited, because dependency updates rewrite the lockfile.
2. Update `acc`, then branch `chore/release-<version>` from it.
3. List what changed since the last release: `git log --no-merges --oneline v<previous>..HEAD`.
4. Choose the version with the owner. Before 1.0.0 a minor version may change the API, and a patch
   version may not. A version that was ever on npm, or that is staged there now, cannot be used.

## 2. The release commit

1. Draft the `CHANGELOG.md` entry, `## [<version>] - <YYYY-MM-DD>`, under the Keep a Changelog
   headings. Write for someone who uses the package: what changes for them, not how the work was done.
   **Show the draft and wait for the owner's yes.** Write it with the Write tool to a scratch file and
   splice it in with a short `node -e` that refuses to run when the version is already there. No
   heredocs.
2. Set the version in three places: `package.json`, and in `package-lock.json` both the top-level
   `version` and `packages[""].version`.
3. `npm run sbom`, then `npm run sbom:check`. Earlier SBOMs stay where they are.
4. Update anything in `README.md` that names the released version. The README is part of the
   package, so what it says at this commit is what npm shows for this version for good.
5. Run the checks of the pre-push hook, and `npm ci --dry-run`.
6. Ask, then commit: `Release <version>`.

## 3. Into acc, and the promotion

1. Push the branch and open its pull request into `acc`. The owner merges it.
2. Open the pull request from `acc` into `main`, "Promote acc to main: release <version>". Nothing
   else may be merged into `acc` until it is merged, because it would join the release.
3. The owner merges it. `publish.yml` then stages the version on npm. Report the run, and the commit
   and sha512 in its summary.

If `stage` fails because the version is staged already, the owner approves or rejects that one, and
the job is run again.

## 4. The owner's approval

Give the owner these commands. They need the owner's own npm login and two-factor authentication:

```sh
cd "$(mktemp -d)"
npm stage list @open-regels/edge-rule-engine        # the stage id
npm stage download <stage-id>
openssl dgst -sha512 -binary ./*.tgz | base64 -w0   # must be the sha512 in the job summary
npm stage approve <stage-id>                        # this makes it public
```

`npm stage view` shows a SHA-1 at most, so compare the downloaded tarball.

A version that is approved cannot be replaced: npm lets nobody publish the same number again. When in
doubt, the owner rejects it (`npm stage reject <stage-id>`).

## 5. After the approval

Run the npm commands from an empty folder: in the repository, `.npmrc` holds `npm pack` to versions
older than 14 days.

1. Check that the sha512 is the same, that there is provenance, and that `latest` is the new version:

   ```sh
   npm view @open-regels/edge-rule-engine@<version> dist.integrity dist.attestations dist-tags.latest --json
   ```

2. Ask, then tag **the commit that was staged** (the merge commit on `main`) `v<version>`, push the
   tag, and create the GitHub release with the changelog entry and the tarball downloaded from npm
   (`npm pack @open-regels/edge-rule-engine@<version>`), so both places carry the same file.
3. Update the local `acc` and `main`, and delete the release branch.

PA and any other repository with the 14-day cooldown can take the version 14 days later.
