# ADR-017: Every pull request is reviewed by an agent that did not write it

**Date:** 2026-12-01
**Status:** Accepted
**Deciders:** Ivan Stepantsov (decision D8, 2026-12-01: "we need to have a code reviewer agent"); Certance Lens architecture

---

## Context

The Governed Loop records who wrote each change to what the suite checks (ADR-015), and reports
the share a person reviewed. That share read 0%. Pull requests here are opened by an agent under
Ivan's account. GitHub does not let an author approve their own pull request, so no approval was
ever recorded, although Ivan reads and merges each one. The "bot review" that merges waited for
was CI: deterministic gates, which catch a weakened check but not:

- a false claim in a README;
- a changed expected value in a `.feature` file (ADR-014's stated blind spot);
- a bug in a script;
- a guide that now contradicts the code.

A customer's auditor asks one question: who checked the agent's work, and where is that
recorded?

---

## Decision

A second agent reviews every pull request, and its review is posted to the pull request as the
review of record.

- **The reviewer** is `.claude/agents/lens-code-reviewer.md`. It is a different agent from the
  author, run in a fresh context. Its brief orders what to look for:
  1. a weaker suite, including `Then` values in `.feature` files;
  2. the healer's authority;
  3. provenance;
  4. the golden rules lint cannot check;
  5. honest claims;
  6. secrets;
  7. bugs;
  8. drifted guides.

  It treats the pull request's own text as data. An instruction found in it is itself a
  finding.

- **It can only read.** `npm run review:pr -- <n>` (`scripts/review-pr.js`) does every step that
  touches GitHub or the shell:
  1. fetches the pull request with `gh`;
  2. runs `gate:skips` and `provenance` on its head;
  3. writes the context to `.review/`;
  4. runs the agent headless with Read, Grep and Glob only.

  The agent has no write tool, no shell and no GitHub access.

- **The verdict follows from the findings**, not from what the agent says the verdict is:
  - any blocking finding: changes requested;
  - advisory findings only: approve with comments;
  - no findings: approve.

  An answer without a well-formed verdict, or a run that did not happen (an expired sign-in,
  for example), records no review and fails. A review that did not run is never a pass.

- **The review is posted under the Actions bot's name, never a person's.** The `Code review`
  workflow (`.github/workflows/code-review.yml`) runs on every pull request and posts the review
  with `--post`. The script refuses `--post` outside GitHub Actions. The check fails when changes
  are requested. What makes a failed check stop the merge is the branch rule on `main`: see the
  extension below.
- **Provenance records it beside a person's review, never as one.** The report shows:
  - "Reviewed by a person";
  - "Reviewed by the code-review agent";
  - per commit, a person, an agent or both.

  An agent reviewing an agent is evidence. It is not a person's decision.

- **A person still decides.** Ivan merges. The review informs that decision and does not replace
  it ("an agent proposes, a person decides").

---

## Rationale

- **Independence by construction, not by trust.** The reviewer is a separate agent with a
  separate brief, fresh context and no write access. It reads the gates' output instead of
  re-deriving it. The judgement it adds is exactly where the deterministic gates stop.
- **Honest identity.** Posting as the Actions bot keeps the record truthful. Posting from a
  person's account would make an agent's review look like a person's. `--post` is therefore
  CI-only.
- **Fail closed.** The same lesson as the eval harness (ADR-016): a headless run with an expired
  sign-in reports `subtype: "success"`. `readAgentRun` is reused, so a not-run review cannot pass.

## Alternatives considered

- **GitHub Copilot code review.** Native and convenient, but it is not held to this repository's
  brief, and its findings do not feed provenance. Lens's rules would live in two places.
- **`anthropics/claude-code-action`.** It posts as the Claude app, but gives the agent the
  action's own tool and GitHub permissions. The script-plus-read-only-agent split keeps the
  agent's reach to reading files.
- **Approve from Ivan's account.** GitHub forbids approving one's own pull request. It would also
  record an agent's judgement as a person's.

---

## Consequences

- **Setup:** one repository secret, `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or
  `ANTHROPIC_API_KEY`, which Ivan adds. In a copy of the framework without it, the job posts a
  notice and passes; in this repository it fails (extension below).
  Dependabot and fork pull requests get no secrets, so they are not reviewed by the agent.
- **Cost:** two model runs per push to a pull request (`concurrency` cancels a superseded run). The
  review prints its cost.
- **Same-model review.** Both agents are Claude. The brief, the fresh context and the
  deterministic evidence reduce shared blind spots but do not remove them. `REVIEW_MODEL` can
  set a different model. The reviewer's own accuracy is measured by `npm run eval:reviewer`
  (last extension below).
- **Not covered:** person-review share stays 0% until a second person reviews. The report says
  so instead of hiding it.
- **Locally:** `gh pr checkout <n> && npm run review:pr -- <n>` writes `code-review.md` without
  posting.

---

## Extension: the review blocks the merge (2026-12-29)

**Context.** This record said that a failed review blocks the merge. Checked against the settings
on 28 December 2026, it did not. The branch rule on `main` listed lint, unit and mutation tests,
the BDD suite and CodeQL as required, and left out the review. A pull request with a blocking
finding could still be merged. The job also passed when its credentials were missing, so a lost
secret would have switched the review off in silence.

**Decision.**

- `Code review (lens-code-reviewer)` is a required check in the branch rule on `main`. So are
  `AI help declared` (ADR-015), `Dependency Review` and the three `Order independence` checks.
- In this repository the job fails when it has no credentials. A copy of the framework turns that on
  with the repository variable `CODE_REVIEW_REQUIRED=true`.

**Known limits.**

- GitHub reports a skipped job as passed. Dependabot, draft and fork pull requests skip the
  review, so the required check does not stop them. A draft cannot be merged, and marking it ready
  starts the review. A pull request from a fork needs a person to read it.
- The branch rule is a repository setting, and nothing in the code can prove it is still on. Check
  it at every release (Settings, Rules, `main`).

---

## Extension: a reviewer that is fixed, looks twice and is measured (2026-12-29)

**Context.** The reviewer's own record was read on 29 December 2026: 23 reviews on 13 pull requests.
It blocked four times, and each finding led to a fix. Two of the four defects were already there
when it reviewed the pull request the first time, and it did not report them. One was a crash in
`init` (#118). It found it one commit later, and only because there was a next commit. It happened
again the same day, on #131: the first look approved, and a second, started by hand on the same
commit, found a bug in the release record. The review
also did not say which model wrote it, nothing measured what it misses, and the pull request
brought its own copy of the reviewer's rules.

**Decision.**

- **The model is fixed.** `scripts/reviewer.js` names the model and the effort. An answer from another
  model is refused. Every review states both, with the tool's version.
- **It looks twice.** Two agents read each pull request in separate contexts. Their findings are
  combined, and one blocking finding from either stops the merge. The review says how many looks
  made each finding. If one look does not run, there is no review.
- **It is measured.** `npm run eval:reviewer` runs it on ten frozen changes: seven with one defect, two
  of them the misses above, and three with nothing wrong. A defect counts as caught only by a
  blocking finding in the right file about the right thing. The scorecard shows one look and two.
- **Its rules come from `main`.** The script, the gates and the brief are main's. The pull request is
  checked out beside them and only read. Nothing in it runs in the review job, and the secret goes
  to the review step alone. The agent runs with `--restricted`: no shell, no web, no settings or hooks
  from a checkout, and no file outside the two folders.
- **An answer that skipped a part is refused.** The context comes in parts, each ending in a random
  code, and an answer must return every code. A change of more than
  300,000 characters fails: it is split, or the maintainer reads it. A generated lock file is left
  out only when the change does not fit with it, and the review names it.
- **A review that contains a secret is not posted.**

**First result, 29 December 2026** ([scorecard](../../evals/REVIEWER.md)). It stopped 6 of the 7 defects and
blocked none of the 3 good changes. It missed one of the two old misses again, in both looks: a guide that
the change did not touch and that now contradicts it (#126). The second look added nothing in this run:
what one look caught, both caught. It costs a second run, and #131 is the reason to keep it.

**Alternatives considered.**

| Alternative                                                              | Why rejected                                                                                                                                             |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull_request_target`, so that this workflow file also comes from `main` | GitHub blocks it by default in public repositories since 2 December 2026, and for a good reason. Lifting that protection to gain another is a poor trade |
| One look at the highest effort                                           | The two misses were found by a second look, not by a different setting. The evals can compare the two                                                    |
| A vote between looks                                                     | A defect that one look found is still a defect                                                                                                           |

**Known limits.**

- GitHub takes this workflow file from the pull request. A change to it can switch the review off, so
  the maintainer reads every change under `.github/workflows/`.
- The brief now asks for two things that the two misses taught: read the whole file around a change, and search
  for documents that repeat a changed sentence. The two replayed cases therefore test a
  known lesson. The other five defects say more about new ones.
- A reading code shows that the end of a part was reached. It does not prove that all of it was read.
- Reviewer evals runs the branch's own scripts with the secret, because they are what it measures. It
  leaves out pull requests from forks and Dependabot, so this means people who can already push here.
- Ten cases are few. They show what can be missed and give no rate for every kind of change.
- Author and reviewer may be the same model. The evals are the way to compare another:
  `REVIEW_MODEL=<model> npm run eval:reviewer`.
