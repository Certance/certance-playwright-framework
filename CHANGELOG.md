# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries say what changed **and what it was found to be wrong about**. A framework
whose subject is test honesty should keep an honest history.

## [Unreleased]

## [1.1.0] — 2026-12-29

From a general framework to one that governs what AI agents may do to a test suite, and that
points at your application in under a minute. The release record on the release page says what was
checked on this exact commit, and what is still open.

### Added

- **Your application, one command** (#64, #73, #92, #93, #94): `npm run init` replaces the demo
  layer with yours, with sign-in by authenticator code, by single sign-on or by hand once, and an
  API lane from one live request.
- **From a business specification to evidence** (#53, #81): a product page taken to requirements,
  scenarios and results, with a runbook.
- **What an agent may not do** (#55, #62, #90): CI fails a pull request that mutes a test, removes
  or changes an assertion, or lowers a requirement's priority without a written reason.
- **Failure triage and a healer with limits** (#98, #99, #117): every failure is classified first; the
  healer may change locators only, on test defects only, and a stop hook enforces it.
- **Who wrote each change** (#100, #113): commits that change the suite, or the code that governs it,
  declare their author. Every pull request now also says whether AI helped, with which tool and on
  which parts, and CI checks the answer (ADR-015).
- **A reviewer agent that did not write the change** (#111): it reads pull requests without write
  access and posts its review as the Actions bot. Its blocking finding stops the merge (ADR-017),
  and ADR-019 says why a regulated team needs a person as well.
- **A reviewer that is fixed, looks twice and is measured** (ADR-017): the model is named in every
  review, one blocking finding from either look stops the merge, its rules come from `main`, and
  `npm run eval:reviewer` runs it on ten changes with known answers. First result: 6 of 7 defects
  stopped, none of 3 good changes blocked ([scorecard](evals/REVIEWER.md)).
- **Agent evals** (#101, #117): the healer on frozen cases with known right answers.
- **Quarantine lane** (#114): a known intermittent defect runs on every pull request without blocking
  it, with an owner and an end date.
- **Reports** (#71, #72, #110): one HTML quality report per run, page performance budgets, and JUnit
  results for Azure DevOps and GitLab.
- **Corporate networks and other platforms** (#95, #96, #126): a proxy runbook, measured, and templates
  for Azure DevOps and GitLab. GitLab's has run on GitLab; Azure DevOps' has not run yet.
- **Release record**: `.github/workflows/release.yml` drafts a release with ten criteria, each Met or Not
  met with its evidence, and attaches the reports for good.
- **API lane** (#15) — the framework exercised against a real REST API with no browser:
  projects, tasks, labels, filtering, and an unauthenticated request that must be
  rejected. Gives the `api` fixture its first consumers.
- **Live contract checks** (#17) — Zod schemas run against what the application actually
  sends, not against stubs written alongside them.
- **Task-management UI showcase** (#19) — a real journey through the demo application,
  seeded over the API and asserted in the browser, with each claim cross-checked at the
  server.
- **Requirement traceability with real requirements** (#14) — `requirements/*.md`,
  `@req:` tags, and the matrix wired into CI. Gaps are recorded, not hidden.
- **`AGENTS.md`** (#21) — one instruction file for AI coding agents; the other agent
  files now point at it.
- **`docs/GOLDEN_RULES.md`** (#20) — which mechanism enforces each of the twelve rules,
  including why three cannot be enforced by a linter.
- **`framework-tests/`** (#18) — tests of the framework's own helpers, separated from
  tests of the application, plus a README map of where each lane lives.

### Changed

- **Covered means asserted** (#51): a scenario that passes without checking anything grades
  `structural` and no longer counts as covered. A missing priority counts as critical (#89).
- **Each test counts once, by its latest result** (#119): an earlier pass no longer outvotes a failure.
- **The core and the target application are separate layers** (#63), and lint enforces it.
- **Nine of the twelve golden rules are now lint-enforced** (#20), up from five. New
  rules cover fixtures over hooks, test independence, mocking through the `network`
  fixture, synthetic-data-only, and Page Object injection. `force: true`, element
  handles, `networkidle` and `page.$eval` are now rejected.
- **`failOnFlakyTests` in CI** (#16). A test that fails and passes on retry now fails
  the build instead of logging "1 flaky" under a green tick.
- **Security gates actually run** (#11). `continue-on-error` removed from CodeQL;
  Dependency Review enforces `fail-on-severity: high`.

### Fixed

- **A claim about the reviewer agent.** ADR-017 said that its failed review blocks a merge. The branch
  rule did not require it, and the job passed without credentials. Both are corrected.
- **Single sign-on through a popup, and sign-in at `/`** (#118), found on an application the framework
  had never seen.
- **The suite passes in any order** (#97): one saved session shared by every test failed 22 of them once a
  run outlasted its token.
- **CodeQL high-severity alert** (#11) — the CI-summary renderer escaped `|` without
  escaping the escape character first, so a message containing `\|` broke out of the
  Markdown table. Six regression tests, four of which fail against the old code.
- **Three transitive advisories** (#12) — `fast-uri` (2 high), `brace-expansion` (high),
  `qs` (moderate). Each needed a different remedy; `npm audit` now reports zero.
- **Flaky sign-in, twice** (#16, #19). First: the scenario destroyed the session it was
  given and lost a race with the application's own start-up. Fixed structurally, by
  running sign-in scenarios in a project that injects no session. Second: the login
  rate limiter — shared with token refresh, ~8 per IP per minute — was being spent by
  another lane. Fixed by signing in once per run and ordering the lanes.
- **Documentation that taught the bug** (#16, #21) — `skills/core/auth.md` recommended
  the clearing pattern that was flaky, and the Copilot instructions told agents to use
  `page.route()` and faker directly, both of which lint now rejects.

### Known

- `POST /api/v1/tasks/{id}` on the reference application returns an empty `identifier`
  while create, fetch and list return `"#1"`. A defect in the application under test,
  found by the contract checks on their first live run, pinned by a characterisation
  test rather than hidden by loosening the schema.

## [1.0.0] — 2026-08-18

### Added

- Initial public release: Playwright + playwright-bdd, the twelve golden rules, Page
  Objects, fixtures for auth/data/network/a11y/API/cleanup/performance, Allure and CTRF
  reporting, mutation testing, and the agent briefs.
- Self-hosted reference application (#10) — the suite starts it, provisions an account
  and signs in, so the framework is proven against something it does not control.
  Chosen after a hosted candidate passed locally and was blocked by a bot challenge in
  CI. TodoMVC remains as the portability lane.
- SonarQube analysis, unit coverage, and preflight checks (#4, #5).

### Removed

- A home-grown credential-encoding scheme, and `validate-env.js`, which exited non-zero
  on a clean clone of the repository's own reference implementation (#3).

[unreleased]: https://github.com/Certance/certance-playwright-framework/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/Certance/certance-playwright-framework/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Certance/certance-playwright-framework/releases/tag/v1.0.0
