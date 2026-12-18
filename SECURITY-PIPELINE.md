# Pipeline supply-chain posture

Policy: nothing a pipeline downloads or runs may float. Use a commit hash, digest or exact version
wherever one exists. This follows `open-regels/pa` and `open-regels/ttl-editor`; the reasons behind
the checks they share are written out in ttl-editor's `SECURITY-PIPELINE.md`. The design is
[`docs/superpowers/specs/2026-12-18-supply-chain-ci-design.md`](docs/superpowers/specs/2026-12-18-supply-chain-ci-design.md).

`acc` is the integration branch, and `main` holds what is released. Both change only through a pull
request, and only `acc` is promoted to `main`.

## Manual prerequisites

These are settings on GitHub, not files, so nothing in a diff shows them.

- The Renovate GitHub App has access to the repository.
- Dependabot alerts are on: Renovate's fast route for security fixes depends on them.
- Secret scanning and push protection are on. Transferring the repository switches both off.
- `SEMGREP_APP_TOKEN` is a repository secret.
- The issue labels `security`, `ci` and `dependencies` exist.
- The rulesets in `.github/rulesets/` are applied. The files are the record; change both together.
- The environment `npm` exists and deploys from `main` only.

On npm, for the package `@open-regels/edge-rule-engine`:

- The trusted publisher is this repository, `publish.yml`, the environment `npm`, for staging only.
- The package requires two-factor authentication and disallows tokens.
- The organisation `open-regels` has a second owner, so that one lost device locks nobody out.

## Pinned

| Dependency                  | Pin                                                   | Version | Maintained by                                                             |
| --------------------------- | ----------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| `actions/checkout`          | `3d3c42e5aac5ba805825da76410c181273ba90b1`            | v7.0.1  | Renovate                                                                  |
| `actions/download-artifact` | `9000827ccba6bdab643e8b6fd33ac0654aef8333`            | v8.0.2  | Renovate                                                                  |
| `actions/setup-node`        | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`            | v7.2.0  | Renovate                                                                  |
| `actions/upload-artifact`   | `cf430e030ddbb5b0abf93d22962f4752f3646cd9`            | v7.0.2  | Renovate                                                                  |
| `zizmorcore/zizmor-action`  | `1b4550e929643b8b26a62303c6bd64814271a4f1`            | v0.9.2  | Renovate                                                                  |
| zizmor (the audit tool)     | `version: '1.29.0'` in `zizmor.yml`                   | 1.29.0  | Renovate; merge the action update first                                   |
| semgrep                     | `semgrep==1.176.1` in `semgrep.yml`                   | 1.176.1 | manual                                                                    |
| Renovate config validator   | `renovate@44.50.3` in `zizmor.yml`                    | 44.50.3 | manual                                                                    |
| Node.js                     | `.nvmrc`                                              | 24.22.3 | Renovate                                                                  |
| Node.js, in the job `stage` | `node-version: '24.22.3'` in `publish.yml`            | 24.22.3 | Renovate; keep equal to `.nvmrc`                                          |
| Node.js, the lowest         | `node-version: '22.12.0'` in `ci.yml`, with `engines` | 22.12.0 | manual, with `engines`: a promise to consumers, so off in `renovate.json` |
| npm dependencies            | `package-lock.json`, integrity hash per package       | 3       | Renovate                                                                  |

`npm run check-supply-chain` compares the actions in this table with the workflows and resolves each
hash against GitHub. Renovate does not edit this file: when it updates an action, update the row on
the same branch before merging.

## Checks

| Check              | Workflow               | Required on   | Covers                                                                                                                                                  |
| ------------------ | ---------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`            | `zizmor.yml`           | `acc`, `main` | Workflow analysis, the Renovate config, the lockfile (matches `package.json`, complete), formatting, registry signatures, action pins and this register |
| `lockfile-review`  | `zizmor.yml`           | `acc`         | What a pull request changes in the lockfile, the register entry of each new direct dependency, and the cooldown                                         |
| `scan`             | `semgrep.yml`          | `acc`, `main` | Semgrep Code and Supply Chain                                                                                                                           |
| `test`             | `ci.yml`               | `acc`, `main` | The install, lint, types, the tests of `scripts/`, the unit tests and the coverage floor                                                                |
| `test-node-22`     | `ci.yml`               | `acc`, `main` | The unit tests on the lowest Node that `engines` promises                                                                                               |
| `build`            | `ci.yml`               | `acc`, `main` | The build, the packed tarball installed in an empty project, the size budget and the demo page                                                          |
| `promotion-source` | `promotion-source.yml` | `main`        | A pull request into `main` comes from `acc` in this repository                                                                                          |

Required checks match by job name, so renaming a job means updating the rulesets. A required check
that does not report blocks a pull request for good, so each one runs on every pull request, whatever
it changes or targets. `promotion-source` runs only on pull requests into `main`, the one branch that
requires it: a result from a pull request into `acc` would still count, on the same commit, after a
retarget. GitHub itself starts no run while a pull request has a merge conflict, or when its head
commit says `[skip ci]`; resolve the conflict or push a commit.

Retargeting a pull request runs only `promotion-source`. To run the others against the new base,
close and reopen the pull request once its runs have finished: a cancelled run counts as a failed
check.

**Coverage floor.** Each file in `src/` reaches 90% of its branches, and a file that no test runs
fails. A file may stay below the floor only while `coverage-ratchet.json` lists it, at a figure it may
not fall below, and it leaves the list once it reaches 90%. The list is empty.

## Dependencies

**The register.** Each direct dependency has an assessment in `dependency-register.json`, against the
[six criteria](https://github.com/sgort/linked-data-explorer/blob/acc/docs/dependency-criteria.md) the
sibling repositories use. `lockfile-review` fails a pull request that adds one without an entry, or
with an entry the npm registry or GitHub contradicts. `lockfile-review.json` holds the licences that
need no reason and the cooldown.

Three workflows are not required checks:

- **`dependency-audit`**, daily: `npm audit` on `acc` and `main`. A high or critical advisory in a
  runtime dependency fails it and opens an issue, which it closes again when the audit is clean.
- **`dependency-review`**, every quarter: an issue with the evidence for each direct dependency, for a
  person to decide keep, replace or accept.
- **`release-sbom`**: each release commits a list of its runtime dependencies (`npm run sbom`) in
  `docs/sbom/`. A push to `main` fails without the file for the version in `package.json`. Version 0.1.0
  has none.

## Publishing

A promotion to `main` runs `publish.yml`. When the version in `package.json` is not on npm yet, the job
`pack` tests, builds, packs and checks it, and the job `stage` stages that tarball on npm. An owner
then inspects it and approves it with two-factor authentication; until then it is not public.

- **No npm token exists**, in GitHub or elsewhere. npm trusts the workflow through a short-lived
  identity token, and only to stage.
- **`stage` runs nothing from the repository and installs nothing.** It holds the identity token, so it
  only compares the tarball with the hash from `pack` and hands it to npm.
- **Provenance.** npm records which commit and workflow built the version:
  `npm view @open-regels/edge-rule-engine dist.attestations`.
- **A promotion that is not a release** publishes nothing when its version is on npm already, and fails
  when its version has no SBOM.

The steps are in [`.claude/commands/bump-release.md`](.claude/commands/bump-release.md).

## Cooldown and install scripts

No package version younger than 14 days is taken: `.npmrc` (`min-release-age`) holds npm to it, and
`renovate.json` (`minimumReleaseAge`) holds Renovate to it. An urgent security fix may skip it: set
the flag to zero days on that one command, never in `.npmrc`, and say why in the pull request.

A dependency's install script runs only when `allowScripts` in `package.json` lists it as `true`.

## Accepted exceptions

- **Forks.** GitHub gives a pull request from a fork no secrets, so `scan` cannot pass there. A
  maintainer pushes the branch to this repository instead.
- **No bypass.** The rulesets have no bypass actors. When Semgrep, npm or GitHub's API is down,
  merges wait, or an administrator edits the ruleset.
- **Dependencies of the tools.** Semgrep and the Renovate validator are pinned, but what they depend on
  is resolved when they are installed. The job that installs Semgrep passes `SEMGREP_APP_TOKEN` to its
  scan.
- **The runner image.** `ubuntu-24.04` names a release; GitHub rebuilds the image about weekly.
- **The checks come from the pull request.** A pull request runs its own copy of the workflows and
  scripts, and no approval is required, so a change that weakens a check shows only in the diff.
