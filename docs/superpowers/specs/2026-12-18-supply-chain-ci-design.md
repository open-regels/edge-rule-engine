# Design: supply-chain CI and npm publishing

Status: approved by the owner on 18 December 2026, and carried out that day with release 0.2.0.

## Intent

edge-rule-engine (ERE) will be published on npm, with PA (`open-regels/pa`) as its first consumer.
Today one CI job checks it, nothing protects `main`, and `SEMGREP_APP_TOKEN` is set but unused.
ERE gets the CI checks and audits of ttl-editor (TTL), linked-data-explorer (LDE),
ronl-business-api (RBA) and cprmv that are relevant to a published npm package, and their
branch workflow.

## Decided by the owner

- Port all relevant checks and audits of TTL, LDE, RBA and CPRMV.
- Branches `acc` and `main`: pull requests go into `acc`, promotions from `acc` into `main`.
- The package is published on npm. A promotion to `main` **stages** the release; it becomes public
  only when the owner approves it on npm with two-factor authentication (2FA).

Everything else below is a proposal by the builder.

## Goals

- Nothing reaches `acc` or `main` except through a pull request with green required checks.
- A compromised dependency, action or workflow cannot publish a version on its own.
- A consumer can verify where a version was built (npm provenance), and the dependencies of every
  released version can be looked up (SBOM).

## Non-goals

- Container images, Azure deploys, preview environments, E2E stacks, certificate and
  `security.txt` checks, OpenAPI lint, a GitLab mirror: ERE has nothing for them to check.
- RBA's cooldown proof and accepted-advisories list: add them when they are needed.
- Running Operaton in CI: decided against on 11 December 2026 (`docs/plan.md`, section 6).
- Wiring ERE into PA's CI: separate work, in PA.

## Anti-goals

- A long-lived npm token in GitHub, or any route that publishes without the 2FA approval.
- A required check that does not report on some pull requests and so blocks them forever.
- Scripts that quietly differ from their source. Each ported script names its source repository
  and commit, and every deliberate difference.

## Approaches considered

| Choice              | Options                                    | Picked                                                                                                                                          |
| ------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| How npm receives it | Staged; or published directly on promotion | **Staged** (owner). One more step per release, but a compromised workflow cannot publish alone.                                                 |
| Source of the port  | PA; TTL; CPRMV                             | **PA** for the workflows, as it has the same npm policy and the lightest set; **TTL** where it is better (below). CPRMV's scripts are for PyPI. |
| Delivery            | One pull request; or three                 | **Three**, so that each can be reviewed and the checks are proven before they are required.                                                     |

## Design

### Pull request 1: branches and checks

`acc` is created from `main` and becomes the default branch, so Renovate targets it too. The two
open Renovate pull requests (#14, #15) are retargeted to `acc`.

| Check              | Workflow               | Covers                                                                                                                                                                                                |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`            | `zizmor.yml`           | zizmor, the Renovate config, lockfile against `package.json`, lockfile completeness, formatting, registry signatures, action pins against GitHub and the register in `SECURITY-PIPELINE.md`           |
| `scan`             | `semgrep.yml`          | Semgrep Code and Supply Chain, `semgrep ci --no-suppress-errors`                                                                                                                                      |
| `test`             | `ci.yml`               | `deps:check`, lint, typecheck, unit tests with branch coverage, on the Node version of `.nvmrc`                                                                                                       |
| `test-node-22`     | `ci.yml`               | Unit tests on Node 22.12.0, the lowest version `engines` promises (below)                                                                                                                             |
| `promotion-source` | `promotion-source.yml` | On a pull request into `main`: fails unless it comes from `acc` in this repository. Runs on no other pull request, because a green result would still count on that commit after a retarget to `main` |
| `build`            | `ci.yml`               | Build, size budget, demo build, and the package check (below)                                                                                                                                         |

- These replace the single `check` job. None has a branch or paths filter on `pull_request`.
- Jobs run on `ubuntu-24.04`, not `ubuntu-latest`, with a read-only token.
- **Node versions.** `engines` becomes `>=22.12.0` (it is `>=22`), because Vitest and Vite do not
  support an older 22 and an untested promise should not be published. That Node's npm does not know
  ERE's install-script policy, so the job installs with `--ignore-scripts`.
- **Package check** (new): `npm pack`, install the tarball in an empty project outside the
  repository, import all three entry points, evaluate one small decision, and fail when `dist/`
  is missing or a test file is in the tarball.
- **Coverage floor:** 90% branches per file, checked by a port of CPRMV's `check-coverage`. A file
  below that today gets its current figure as its threshold; those figures only go up. (Not Vitest's
  own thresholds: its global floor also counts the files that have a threshold of their own.) This needs
  `@vitest/coverage-v8` as a development dependency.
- From PA: `audit-signatures.sh` and `.semgrepignore`. From TTL: `.github/zizmor.yml`,
  `check-supply-chain` (without its linked-data-explorer exception) and `check-lockfile-complete`.
- `cross-spawn` (a development dependency with a critical advisory) goes from 7.0.6 to 7.1.2, which
  is older than 14 days. `minimatch` has a low advisory and follows when its fix is old enough.
  What `scan` reports on its first run is not known yet; findings are triaged before it is required.
- The two open Renovate pull requests need a rebase or a reopen after retargeting, because
  retargeting alone does not start the checks.
- `SECURITY-PIPELINE.md` records the policy, pins, checks, rulesets and manual settings.

**Rulesets**, kept in `.github/rulesets/` and applied once each check has run. Both block deletion and
force pushes and require a pull request, merge commits only, zero approvals, no bypass actors.

- `acc`: `audit`, `scan`, `test`, `test-node-22`, `build`; `lockfile-review` is added after pull
  request 2.
- `main`: `audit`, `scan`, `test`, `test-node-22`, `build` and `promotion-source`. Not
  `lockfile-review`: it judged each change on its way into `acc`, and `promotion-source` makes sure
  there is no other way in.

**Repository settings:** Dependabot alerts (Renovate's fast route for security fixes depends on
them), secret scanning and push protection on; labels `security`, `ci` and `dependencies`.

### Pull request 2: dependency governance

- **`lockfile-review`** (in `zizmor.yml`, required on `acc`): the lockfile diff and the dependency
  gate. The scripts are the same in PA and TTL; the job is TTL's, which handles one lockfile. A new direct dependency needs an
  entry in `dependency-register.json`; a version younger than 14 days blocks. The baseline
  assesses every current direct dependency against LDE's `docs/dependency-criteria.md`.
- **`dependency-audit`**: daily on `acc` and `main`; fails on a high or critical advisory in
  shipped dependencies, lists the rest, and keeps one tracking issue.
- **`dependency-review`**: quarterly, one issue per quarter.
- **`release-sbom`**: TTL's `write-sbom`, which ignores the npm version that generated the file.
  `docs/sbom/edge-rule-engine-<version>.cdx.json` is committed with each
  release. The check on `main` requires a file for the current version, so there is no promotion
  between this pull request and 0.2.0.

### Pull request 3: publishing

**Package.** `@open-regels/edge-rule-engine`, so the name shows who publishes it and nobody else
can publish next to it. `private` goes; `repository`, `homepage`, `bugs`, `keywords` and
`publishConfig.access: public` are added. `repository.url` must match the GitHub repository
exactly, or provenance fails. The README, `docs/api.md`, the size script and the demo follow the
new name. Source maps carry their sources, since `src/` is not in the package.

**Workflow** `publish.yml`, on a push to `main`, two jobs:

1. `pack`, read-only: install, test, build, package check, upload the tarball as an artifact. When
   the version in `package.json` is already on npm, the run ends with a note: a promotion without
   a version bump releases nothing.
2. `stage`, with `id-token: write`, in the GitHub environment `npm` (deployable from `main` only).
   It installs nothing and runs no repository code; it downloads the tarball and runs
   `npm stage publish`. npm adds provenance by itself. When npm refuses
   because the version is already staged, the run fails and says so: approve or reject the waiting
   version first. The job summary names the commit that was staged.

The owner then inspects and approves the version on npm with 2FA. After the approval the tag
`v<version>`, on the commit that was staged, and the GitHub release are made, as for 0.1.0.

**Release routine.** A `/bump-release` command modelled on TTL's: version, changelog and SBOM in a
release pull request into `acc`, then the promotion, then the approval, tag and GitHub release.

**First version: 0.2.0.** npm can only trust a workflow for a package that exists, and that trust
lapses unless used within two days. So, on the day of the promotion:

1. The owner stages a throwaway version by hand, `0.0.1-bootstrap.0` with the tag `bootstrap`, which
   makes npm create a public `0.0.0-stage` placeholder. It must not be 0.2.0: npm does not accept a
   version that is already staged.
2. The owner registers the trusted publisher: repository, `publish.yml`, environment `npm`,
   staging only.
3. The promotion runs; the owner approves 0.2.0 and rejects the throwaway.
4. The owner sets the package to require 2FA and disallow tokens.

In practice the placeholder was enough. npm's documentation does not say whether it is. If it is not, the
owner approves the throwaway, which stays visible under the tag `bootstrap`, and continues with
step 2. Either way 0.2.0 comes from CI, with provenance.

## The npm account (owner)

Create a **personal** npm account with 2FA, then a free **organisation** named `open-regels`. Do not
sign up with `open-regels` as the username: an organisation can have several members, each
with their own 2FA, and a user account with that name would have to be converted first. Add a
second owner, so that a lost device does not lock everyone out.

## Consequences to know

- PA cannot take an ERE version until it is 14 days old, unless it commits an override.
- A pull request from a fork cannot pass `scan`, because GitHub passes it no secrets. Accepted, as
  in the other repositories.
- With no bypass, an outage at Semgrep or npm stops merges until the ruleset is edited.

## Left to the builder

Job layout within a workflow, the exact package-check script, test fixtures, and the wording of
`SECURITY-PIPELINE.md`.
