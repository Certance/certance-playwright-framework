# Evidence: the GitLab template, run on GitLab.com (2026-12-07)

The record behind the "run on GitLab" claims in the README, `ci/gitlab-ci.yml` and
`skills/ci/gitlab.md`. The figures below are copied from the job logs. The GitLab project was
private and temporary, so the pipelines cannot be linked; this file is what stays.

## What ran

|                        |                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| Where                  | GitLab.com, shared runners `saas-linux-small-amd64` (Docker executor)                                         |
| Image                  | `node:24`, digest `sha256:9a870218441ce75f25e49dff2ab2a8eefd47004b77da810b4b51986adf4cffcc`; jobs run as root |
| Pipeline file          | `ci/gitlab-ci.yml` copied unchanged to `.gitlab-ci.yml`                                                       |
| Code                   | `main` at `985be76`, plus the fix later merged as #125                                                        |
| Application under test | this repository's reference app (`npm run setup:app`), no sign-in secrets                                     |

## Run 1: default branch (before the fix)

6 of 7 jobs passed. `unit` failed 1 of 325 tests: `unusedTotp — the claim register > reports a
read-only register as the filesystem error it is, not as a taken code` ("promise resolved
'287082' instead of rejecting"). Root ignores `chmod`, so the test's precondition never
happened. Reproduced as root in the same image digest; fixed in #125.

## Run 2: merge request (with the fix)

7 of 7 jobs passed. Head `31ef4a3`, ref `refs/merge-requests/1/head`.

| Job          | Log result                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| lint         | `✓ docs check: every npm script and repo path referenced in Markdown resolves`, Job succeeded                                                 |
| unit         | `governed-skip gate: no test muted, no assertion removed or changed, no requirement lowered or deleted without a recorded reason ✓`           |
|              | provenance: `1 commit(s) change what the suite checks. Agent-authored: 100%` (read from the commit's `Provenance: agent=claude-code` trailer) |
|              | `Test Files 18 passed (18)`, `Tests 325 passed (325)`                                                                                         |
|              | `Final mutation score of 88.95 is greater than or equal to break threshold 70`                                                                |
| suite        | `76 passed (1.8m)`                                                                                                                            |
| order: [101] | `76 passed (2.0m)`                                                                                                                            |
| order: [202] | `76 passed (2.0m)`                                                                                                                            |
| order: [303] | `76 passed (2.0m)`                                                                                                                            |
| quarantine   | `2 passed (7.6s)`                                                                                                                             |

`gate:skips` and `provenance` run only on merge requests, so run 2 is the one that proves them.

## Not shown by this run

- A self-managed GitLab instance, or runners inside a corporate network.
- Sign-in through CI/CD variables: the reference app needed none.
- Azure DevOps: its template has still not been run there.
