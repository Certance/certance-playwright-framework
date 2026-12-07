# GitLab CI

Load this guide when: running the suite on GitLab.

> Status: **run on GitLab.com by Certance on 2026-12-07**, unchanged, on GitLab's shared Linux
> runners: all 7 jobs green on a merge request, where the integrity gate (`gate:skips`) and
> `provenance` ran too. The first run, on the default branch, failed one unit test that assumed
> a non-root user (fixed in #125; see "Jobs run as root" below). The application under test was this repository's
> reference app, with no sign-in secrets. Not yet run: a self-managed GitLab, or sign-in through
> CI/CD variables. The record, from the job logs: `docs/evidence/2026-12-07-gitlab-run.md`.
> `ci/gitlab-ci.yml` mirrors `.github/workflows/playwright.yml`, which runs on
> every pull request, and `unit/ci-templates.unit.test.ts` fails if the two drift apart.

---

## Set it up

```bash
npm run init -- --url https://staging.your-app.com --login /login --ci gitlab
```

writes `.gitlab-ci.yml` at the repository root from `ci/gitlab-ci.yml` (never over an existing
one). It runs on merge requests and on the default branch, in the `node:24` image:

- **checks**: `lint` (lint, typecheck, docs, agent drift) and `unit` (the integrity gate on
  merge requests, unit tests, mutation testing);
- **suite**: the suite, then in `after_script` (which runs even when tests fail) the test
  summary, performance budgets, requirement traceability and the quality report. The report's
  trend is carried in the cache, per branch with the default branch as the fallback; the
  report and the other outputs are kept as artifacts for 30 days.

## Jobs run as root

The `node:24` image runs every job as **root**, unlike GitHub's runners. Anything that relies on
file permissions (a read-only folder, a file only its owner can read) behaves differently. The
first GitLab run found one unit test that assumed a normal user; it no longer does. Keep it in
mind when a test passes on GitHub and fails only here.

## Sign-in secrets

**Settings → CI/CD → Variables**: add the secrets the application needs, **masked**:
`TEST_USER_EMAIL` and `TEST_USER_PASSWORD` (optionally `TEST_USER_TOTP_SECRET`), or
`STORAGE_STATE_BASE64` from `npm run auth:capture`. GitLab passes them to every job as
environment variables, and one you do not define is simply absent: nothing in the template
needs editing. Mark them **protected** if only protected branches should sign in.

## Test results in the merge request

Already wired. `playwright.config.ts` writes `test-results/junit.xml`, and the suite job
declares it as `artifacts: reports: junit`. GitLab shows the results in the merge request's
test summary and the pipeline's Tests tab. The quality report remains the place a customer
reads.

## Behind a corporate proxy

Self-hosted runners inside a corporate network: see `docs/CORPORATE_NETWORK.md`. Set the proxy
variables as CI/CD variables, and put the test environment in `NO_PROXY`. On a runner with no
internet access, use Playwright's image (`mcr.microsoft.com/playwright`, matching the version in
`package-lock.json`) instead of `node:24` plus `playwright install`.
