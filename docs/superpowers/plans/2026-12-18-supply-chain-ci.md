# Supply-chain CI and npm publishing: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give edge-rule-engine the relevant CI checks of TTL, LDE, RBA and CPRMV, an `acc`/`main` workflow, and releases that are staged on npm for the owner's 2FA approval.

**Architecture:** Three pull requests into `acc`: checks, dependency governance, publishing. Scripts and workflows are ported from `ttl-editor` and `pa`, not rewritten. GitHub and npm settings are separate steps, each with its own go-ahead from the owner.

**Tech stack:** GitHub Actions, Node 24.22.3 (npm 11.19), Vitest 5, zizmor 1.29.0, Semgrep 1.176.1, Renovate.

**Spec:** `docs/superpowers/specs/2026-12-18-supply-chain-ci-design.md`

## Global constraints

- Port sources: TTL = `/home/steven/Development/ttl-editor` at `db87990`; PA = `/home/steven/Development/pa` at `d933030`; CPRMV = `/home/steven/Development/cprmv` at `ba31b3b`. Read with `git show <sha>:<path>`. Each ported file says in its header: source repository, commit, and every deliberate difference.
- Every `uses:` is a commit hash with a version comment. Every job: `runs-on: ubuntu-24.04`, `timeout-minutes`, explicit least `permissions`, checkout with `persist-credentials: false`.
- Required checks match by job name: `audit`, `scan`, `test`, `test-node-22`, `build`, `lockfile-review`, `promotion-source`. None of their workflows has a `branches` or `paths` filter on `pull_request`.
- `engines.node` is `>=22.12.0`. No package version younger than 14 days.
- npm package: `@open-regels/edge-rule-engine`, first npm version `0.2.0`. No npm token anywhere.
- Ask the owner before every commit, push, pull request, GitHub setting and npm action. A step marked **[owner]** is done by the owner; **[go-ahead]** is done by the builder after a yes. The owner merges every pull request.
- No attribution to any AI tool in commits, pull requests or files. No `--no-verify`.
- Never run `npm ci` for the owner, except in pull-request triage; hand them the command. Pinned-version scratch tools go through `npx`.
- Before each commit, run: `npm run deps:check && npm run lint && npm run typecheck && npm test && npm run build && npm run size && npm run demo:build && npm run check-format`. Independent ones may run at the same time.

## Review focus

1. **A required check that never reports** (skipped or filtered), leaving a pull request stuck: every required job runs on every pull request. Task 2, step 5.
2. **The registry is unreachable** when the publish workflow asks whether a version exists: the run fails; it never reads as "not published". Task 8, step 1.
3. **A pull request from a fork whose branch is called `acc`**: refused by `promotion-source`. Task 2, step 1.
4. **A tarball without `dist/`**, as `npm pack --ignore-scripts` makes today: the package check fails. Task 3, step 1.
5. **A source file that no test imports**: it counts as 0% covered instead of being left out of the report. Task 1, step 3.

---

## Part 1: branches and checks (pull request 1)

### Task 0: Branch and install

- [ ] **Step 1 [owner]:** `! npm ci`, so the tools and the git hooks are installed. Check: `npm run deps:check` passes and `git config core.hooksPath` prints `.husky/_`.
- [ ] **Step 2 [go-ahead]:** create `acc` on GitHub from `origin/main` and make it the default branch; retarget pull requests #14 and #15 to `acc`. Check: `gh api repos/open-regels/edge-rule-engine --jq .default_branch` prints `acc`.
- [ ] **Step 3 [go-ahead]:** turn on Dependabot alerts, secret scanning and push protection; create the labels `security`, `ci` and `dependencies`. Check with `gh api repos/open-regels/edge-rule-engine --jq .security_and_analysis` and `gh label list`.

### Task 1: Coverage floor

**Files:** create `scripts/check-coverage.mjs`, `scripts/check-coverage.test.mjs`, `coverage-ratchet.json`; modify `package.json`, `package-lock.json`, `vitest.config.ts`.

**Interfaces:** produces `check(summary, ratchet, floor = 90): string[]` (the problems; empty when it passes) and `npm run test:coverage`.

- [ ] **Step 1: Write the failing test** `scripts/check-coverage.test.mjs`, run with `node --test`. `summary` is Vitest's `json-summary` report.

```js
const file = (pct) => ({ branches: { pct } });
test('passes at the floor', () => assert.deepEqual(check({ 'a.ts': file(90) }, {}), []));
test('fails below it', () => assert.match(check({ 'a.ts': file(89.9) }, {})[0], /a\.ts.*89\.9/));
test('holds a listed file to its figure', () => {
  assert.deepEqual(check({ 'a.ts': file(70) }, { 'a.ts': 70 }), []);
  assert.match(check({ 'a.ts': file(69.9) }, { 'a.ts': 70 })[0], /ratchet/);
});
test('a listed file at the floor must leave the list', () =>
  assert.match(check({ 'a.ts': file(95) }, { 'a.ts': 70 })[0], /remove/));
test('a listed file that is not measured fails', () =>
  assert.match(check({}, { 'a.ts': 70 })[0], /not measured/));
test('ignores the total', () => assert.deepEqual(check({ total: file(10) }, {}), []));
```

- [ ] **Step 2:** `node --test scripts/check-coverage.test.mjs` fails: module not found.
- [ ] **Step 3: Implement.** Port CPRMV's `scripts/check-coverage.py`, including its one-decimal rounding down; paths relative to the repository root; exit 0, 1 (problems) or 2 (usage, or no report). Install with `npm install --save-dev @vitest/coverage-v8@5.1.2`. In `vitest.config.ts`: provider `v8`, `include: ['src/**/*.ts']`, `exclude: ['src/**/*.test.ts']`, reporters `text` and `json-summary`. The `include` is what reports an untested file as 0%. Scripts: `test:coverage` = `vitest run --coverage && node scripts/check-coverage.mjs coverage/coverage-summary.json coverage-ratchet.json`; `test:scripts` = `node --test scripts/*.test.mjs`.
- [ ] **Step 4:** Run `npm run test:scripts` (passes) and `npm run test:coverage`. List each file below 90% in `coverage-ratchet.json` at its reported figure; leave it `{}` when there is none. Run it again: passes. Prove review focus 5: add an untested `src/zz.ts` with one `if`, see it fail, remove the file.
- [ ] **Step 5:** Commit "Add a branch coverage floor per file".

### Task 2: The CI workflow

**Files:** modify `.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `README.md`; create `scripts/promotion-source.mjs`, `scripts/promotion-source.test.mjs`.

**Interfaces:** produces `allowed({ base, head, headRepo, repo }): boolean` and the jobs `test`, `test-node-22`, `build`, `promotion-source`.

- [ ] **Step 1: Write the failing test.**

```js
const repo = 'open-regels/edge-rule-engine';
const pr = (o) => ({ base: 'main', head: 'acc', headRepo: repo, repo, ...o });
test('acc into main', () => assert.equal(allowed(pr({})), true));
test('a feature branch into main', () => assert.equal(allowed(pr({ head: 'fix/x' })), false));
test("a fork's acc into main", () => assert.equal(allowed(pr({ headRepo: 'x/y' })), false));
test('a deleted fork', () => assert.equal(allowed(pr({ headRepo: '' })), false));
test('anything into acc', () => assert.equal(allowed(pr({ base: 'acc', head: 'x' })), true));
```

- [ ] **Step 2:** It fails; implement. The script reads `BASE_REF`, `HEAD_REF`, `HEAD_REPO` and `GITHUB_REPOSITORY` from the environment, never from `${{ }}` inside `run:`; an empty `BASE_REF` (a push) passes. The tests pass.
- [ ] **Step 3: Replace `check` in `ci.yml`.** Triggers: `pull_request` without filters, push to `acc` and `main`. Cancel superseded runs for pull requests only.
  - `test`: Node from `.nvmrc`, `npm ci`, `deps:check`, `lint`, `typecheck`, `test:scripts`, `test:coverage`.
  - `test-node-22`: Node `22.12.0`, `npm ci --ignore-scripts`, `npm test`.
  - `build`: `npm ci`, `build`, `size`, `demo:build`.
  - `promotion-source`: checkout, `node scripts/promotion-source.mjs`.
- [ ] **Step 4:** Set `engines.node` to `>=22.12.0` in `package.json` and the lockfile's root entry, and state it in the README. Check: `npm ci --dry-run --ignore-scripts` exits 0, and the unit tests pass on 22.12.0: `npx --yes node@22.12.0 node_modules/vitest/vitest.mjs run`.
- [ ] **Step 5:** Read the result against review focus 1: no `if:`, `paths` or `branches` can skip a required job on a pull request.
- [ ] **Step 6:** Commit "Split CI into test, Node 22, build and promotion checks".

### Task 3: The package check

**Files:** create `scripts/check-package.mjs`, `scripts/check-package.test.mjs`; modify `package.json`, `ci.yml` (`build` job).

**Interfaces:** produces `problems(paths: string[]): string[]`, and `npm run check:package [-- <tarball>]`, which packs when no tarball is given. Task 8 passes one.

- [ ] **Step 1: Write the failing test.**

```js
const ok = [
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'dist/index.js',
  'dist/index.d.ts',
  'dist/worker.js',
  'dist/worker.d.ts',
  'dist/worker-client.js',
  'dist/worker-client.d.ts',
];
test('a complete tarball', () => assert.deepEqual(problems(ok), []));
test('no dist', () => assert.match(problems(ok.slice(0, 4)).join(), /dist\/index\.js/));
test('a test file', () => assert.match(problems([...ok, 'dist/x.test.js']).join(), /x\.test\.js/));
test('anything unexpected', () => assert.match(problems([...ok, '.env']).join(), /\.env/));
```

- [ ] **Step 2:** It fails; implement. `problems` derives the required entry points from `exports` in `package.json`. The script then creates a temporary project outside the repository, installs the tarball with `--ignore-scripts`, imports every `exports` entry by its package name, and evaluates one decision of `test/fixtures/models/tck-0004-simpletable-U.dmn` with the inputs and result of a recorded case in `test/fixtures/cases`. It removes the temporary project, also on failure.
- [ ] **Step 3:** `npm run test:scripts` and `npm run check:package` pass. Add `check:package` to `build`, after `build`.
- [ ] **Step 4:** Commit "Check the packed package as a consumer gets it".

### Task 4: `audit`, `scan` and the register

**Files:** create `.github/workflows/zizmor.yml`, `.github/workflows/semgrep.yml`, `.github/zizmor.yml`, `.semgrepignore`, `SECURITY-PIPELINE.md`, `scripts/audit-signatures.sh`, `scripts/check-supply-chain.mjs` and `.test.mjs`, `scripts/check-lockfile-complete.mjs`, `.test.mjs` and `.fingerprint.json`; modify `package.json`, `package-lock.json`.

- [ ] **Step 1:** Update `cross-spawn` to 7.1.2 in the lockfile: `npm update cross-spawn --package-lock-only`. Check: `npm audit --json` no longer names it, and the lockfile diff touches nothing else. Then ask the owner for `npm ci`.
- [ ] **Step 2:** Port the scripts from TTL, except `audit-signatures.sh` from PA (the same file). Remove the linked-data-explorer exception and its `ancestor-of-branch` tests from `check-supply-chain`, and the Azure exception. Add the scripts `audit:signatures`, `check-supply-chain` and `deps:lockfile`. If a ported test uses its own runner instead of `node:test`, `node --test` still runs it as a file; confirm that a broken assertion fails.
- [ ] **Step 3:** Port `zizmor.yml`, job `audit` only, from TTL. Take PA's `--ignore-scripts` on the Renovate validator, because ERE's `strict-allow-scripts` refuses Renovate's install scripts. Add the lockfile completeness check to this job. Port `semgrep.yml` from CPRMV. `.semgrepignore` excludes `docs/` and `test/fixtures/`, each with its reason.
- [ ] **Step 4:** Write `SECURITY-PIPELINE.md` after PA's: policy, manual settings, the Pinned table, checks, rulesets, accepted exceptions (fork pull requests, the runner image, no bypass). `GITHUB_TOKEN=$(gh auth token) npm run check-supply-chain` passes. Change one digit of a hash in the table: it fails. Restore it.
- [ ] **Step 5:** Run zizmor locally: `uvx zizmor==1.29.0 --offline .github/workflows`, when `uv` is present; otherwise CI is the first run. No findings.
- [ ] **Step 6:** Commit "Add the supply-chain audit, Semgrep and the pipeline register".

### Task 5: Deliver part 1 and require the checks

**Files:** create `.github/rulesets/acc.json`, `.github/rulesets/main.json`.

- [ ] **Step 1:** Write both rulesets after CPRMV's. `acc` requires `audit`, `scan`, `test`, `test-node-22`, `build`; `main` requires those and `promotion-source`. Merge commits only, zero approvals, empty `bypass_actors`, deletion and force pushes blocked. Commit "Record the branch rulesets".
- [ ] **Step 2 [go-ahead]:** Push the branch and open pull request 1 into `acc`.
- [ ] **Step 3:** Every check reports. Triage Semgrep findings with the owner: a false positive gets an inline `nosemgrep: <rule id>` with its reason.
- [ ] **Step 4 [go-ahead]:** When all are green, apply the `acc` ruleset with `gh api -X POST repos/open-regels/edge-rule-engine/rulesets --input .github/rulesets/acc.json`. The owner merges.
- [ ] **Step 5 [go-ahead]:** Open the promotion `acc` into `main`. When its checks have reported, apply the `main` ruleset. The owner merges. This is the last promotion before 0.2.0.
- [ ] **Step 6:** Ask Renovate to rebase #14 and #15 and confirm that the checks report on them.

---

## Part 2: dependency governance (pull request 2)

### Task 6: The dependency gate and its register

**Files:** create `scripts/lockfile-diff.mjs`, `scripts/dependency-gate.mjs`, `scripts/dependency-review.mjs`, each with its `.test.mjs`, `lockfile-review.json`, `dependency-register.json`; modify `.github/workflows/zizmor.yml`.

- [ ] **Step 1:** On branch `feature/dependency-governance` from `acc`, port the three scripts and tests from TTL unchanged but for the header. They import each other, so they go in together. `npm run test:scripts` passes.
- [ ] **Step 2:** `lockfile-review.json`: PA's `minReleaseAgeDays` 14 and its licence allow-list, with a comment written for ERE.
- [ ] **Step 3:** Write one register entry per direct dependency in `package.json` (two runtime, the rest development), manifest `(root)`, at the locked version. Evidence comes from `GITHUB_TOKEN=$(gh auth token) node scripts/dependency-review.mjs`. Every `why` states what was found; a criterion that does not hold says so and why the package stays. `node scripts/dependency-gate.mjs --check-register` passes.
- [ ] **Step 4:** Add TTL's jobs `lockfile-review` and `lockfile-review-comment`. Deliberate difference: TTL gives `lockfile-review` an `if:` for pull requests only, which is safe because it is required only on `acc` pull requests; keep it.
- [ ] **Step 5:** Prove that the gate blocks, without changing the repository: make a base lockfile in the scratchpad without `@lezer/common` as a direct dependency and a register without its entry; the gate exits 1 and names it. With the real register it exits 0.
- [ ] **Step 6:** Commit "Review lockfile changes against a dependency register".

### Task 7: Daily audit, quarterly review, release SBOM

**Files:** create `.github/workflows/dependency-audit.yml`, `dependency-review.yml`, `sbom.yml`, `scripts/audit-tree.mjs`, `scripts/write-sbom.mjs` and `.test.mjs`; modify `package.json`, `SECURITY-PIPELINE.md`, `.github/rulesets/acc.json`.

- [ ] **Step 1:** Port the scripts and workflows from TTL. Add the scripts `sbom` and `sbom:check`.
- [ ] **Step 2:** `node scripts/audit-tree.mjs local` exits 0. `npm run sbom` writes `docs/sbom/edge-rule-engine-0.1.0.cdx.json`, listing exactly the non-development packages of the lockfile; delete the file again, as 0.1.0 had no SBOM. `docs/sbom/` is added to `.prettierignore`.
- [ ] **Step 3:** Add `lockfile-review` to `.github/rulesets/acc.json`, and the new checks to `SECURITY-PIPELINE.md`. Commit "Audit dependencies daily and review them quarterly".
- [ ] **Step 4 [go-ahead]:** Push, open pull request 2 into `acc`. When `lockfile-review` has reported, update the `acc` ruleset on GitHub. The owner merges.
- [ ] **Step 5 [go-ahead]:** Run `dependency-audit` and `dependency-review` once by hand with `gh workflow run`. The audit is green; the review opens one issue labelled `dependencies`.

---

## Part 3: publishing (pull request 3)

### Task 8: The package and the publish workflow

**Files:** modify `package.json`, `package-lock.json`, `tsconfig.build.json`, `README.md`, `docs/api.md`, `docs/plan.md`, `scripts/size.mjs`, `scripts/check-package.mjs`, `src/worker.ts` and `src/worker-client.ts` (doc comments); create `.github/workflows/publish.yml`, `scripts/release-state.mjs`, `scripts/release-state.test.mjs`.

**Interfaces:** consumes `npm run check:package -- <tarball>`. Produces `releaseState(status, body, version): 'published' | 'unpublished'`, which throws on anything else.

- [ ] **Step 1: Write the failing test.**

```js
const body = { versions: { '0.2.0': {} } };
test('published', () => assert.equal(releaseState(200, body, '0.2.0'), 'published'));
test('a new version', () => assert.equal(releaseState(200, body, '0.3.0'), 'unpublished'));
test('a new package', () => assert.equal(releaseState(404, null, '0.2.0'), 'unpublished'));
test('registry down', () => assert.throws(() => releaseState(503, null, '0.2.0'), /503/));
test('a body without versions', () => assert.throws(() => releaseState(200, {}, '0.2.0')));
```

- [ ] **Step 2:** It fails; implement. The script fetches `https://registry.npmjs.org/@open-regels%2fedge-rule-engine`, writes `state=<value>` to `$GITHUB_OUTPUT`, and exits 2 when it throws. The tests pass.
- [ ] **Step 3: `package.json`.** Name `@open-regels/edge-rule-engine`; remove `private`; add `repository` `{ "type": "git", "url": "git+https://github.com/open-regels/edge-rule-engine.git" }`, `homepage`, `bugs`, `keywords`, `publishConfig` `{ "access": "public" }`. The lockfile's root name follows. Import paths in the README, `docs/api.md`, the size script and doc comments follow; the project itself is still called edge-rule-engine. The worker protocol and the demo title do not change.
- [ ] **Step 4:** In `tsconfig.build.json` set `inlineSources: true` and drop `declarationMap`, which would point at the absent `src/`. `check-package` also fails on a `.js.map` without `sourcesContent`; add that test first.
- [ ] **Step 5: `publish.yml`**, on push to `main` only, concurrency group `publish` without cancelling.
  - `pack`, `contents: read`: `npm ci`, release state; when unpublished: `test:coverage`, `build`, `npm pack`, `check:package` on that tarball, upload it. When published: a note in the summary. Output: `state`.
  - `stage`, `needs: pack`, only when `state == 'unpublished'`; `environment: npm`; `permissions: id-token: write` and nothing else. No checkout, no install. Set up Node 24.22.3 with `package-manager-cache: false`, download the artifact, `npm stage publish ./<tarball> --access public`. On failure: "npm refused to stage. If this version is already staged, approve or reject it on npm, then re-run." The summary names the version, the commit and the tarball's sha512.
- [ ] **Step 6:** Update the Pinned and Checks tables; `check-supply-chain` passes. Commit "Publish to npm as a staged release".

### Task 9: The release routine

**Files:** create `.claude/commands/bump-release.md`.

- [ ] **Step 1:** Write it after TTL's command, with ERE's differences: SemVer instead of CalVer; entries in `CHANGELOG.md` (Keep a Changelog); version in `package.json` and both lockfile places; `npm run sbom`; release pull request into `acc`; promotion; the owner approves on npm; then the tag `v<version>` on the staged commit and a GitHub release with the tarball downloaded from npm. No GitLab step. It stops and asks before every commit, push, tag and release.
- [ ] **Step 2:** Commit "Add the release routine". **[go-ahead]** Push, open pull request 3 into `acc`; the owner merges.

### Task 10: Release 0.2.0

- [ ] **Step 1 [go-ahead]:** Create the GitHub environment `npm`, deployable from `main` only.
- [ ] **Step 2:** Run `/bump-release` for 0.2.0 up to the open, green promotion pull request. Do not merge it yet.
- [ ] **Step 3 [owner], the same day:** stage the throwaway. The builder prepares a scratch folder holding a `package.json` with only the name, version `0.0.1-bootstrap.0`, licence and repository, and a one-line README; the owner runs `npm login` and then `npm stage publish ./<folder> --access public --tag bootstrap`.
- [ ] **Step 4 [owner]:** `npm trust github @open-regels/edge-rule-engine --file publish.yml --repo open-regels/edge-rule-engine --env npm --allow-stage-publish`. If npm says that the package does not exist, approve the throwaway with `npm stage approve <stage-id>` and repeat.
- [ ] **Step 5 [owner]:** Merge the promotion. `publish` is green and `npm stage list` shows 0.2.0.
- [ ] **Step 6 [owner]:** Inspect it with `npm stage view` and `npm stage download`, compare its sha512 with the job summary, approve it, and reject the throwaway if it is still staged. Set the package to "Require two-factor authentication and disallow tokens".
- [ ] **Step 7:** In an empty folder: `npm view @open-regels/edge-rule-engine@0.2.0 dist.attestations` shows provenance and `dist-tags.latest` is 0.2.0. Then **[go-ahead]** the tag and the GitHub release.
- [ ] **Step 8:** Update `docs/plan.md` (section 6, decision 1) and the README's install section in a pull request into `acc`.
