# ADR-019: The second check here is an independent agent, and a regulated team needs a person

**Date:** 2026-12-29
**Status:** Accepted
**Deciders:** Ivan Stepantsov (2026-12-29); Certance Lens architecture

---

## Context

The Certance Standard asks that whoever approves a change neither wrote nor requested it. That rule
is written for banks and other regulated firms, where one person must not be able to change a
payment system alone.

This repository is a different case. It is an open-source test framework with one maintainer, who
directs the agents that write most of it. It moves no money, holds no customer data and is not
regulated. There is no second person to approve a change, and pretending otherwise would be the
kind of claim this framework exists to catch.

---

## Decision

- **The second check is an agent that did not write the change.** `lens-code-reviewer` reads every
  pull request opened from this repository, in a fresh context and without write access (ADR-017).
  A blocking finding stops the merge.
- **The maintainer decides.** No agent merges, publishes a release or changes the branch rule.
- **The record stays honest.** The agent's review is posted by the Actions bot and counted apart from
  a person's. The share reviewed by a second person stays at 0%, and the report says so.
- **A regulated team changes one setting.** In the branch rule on `main`, set required approvals to 1
  or more, and keep the agent's review beside it. The agent then prepares the person's decision
  and does not replace it.

---

## Rationale

An independent check finds defects that the author misses, whoever performs it. On this
repository the reviewer agent has found real ones, among them the gap that let a change weaken its
own reviewer (ADR-015, D9). What an agent cannot give is accountability: someone other than the
author who answers for the approval. A bank needs that. Here the maintainer answers for every merge.

---

## Alternatives considered

| Alternative                                     | Why rejected                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Require one approval from a person now          | There is no second person, so every merge would stop                                                          |
| Count the agent's review as a person's approval | It would make the record false, and a customer who copies the setup would inherit a control that is not there |
| Leave the difference from the Standard unstated | A reader who compares the two would find it, and rightly ask why it was not said                              |

---

## Consequences

- The maintainer reads the review before merging, and remains the only person accountable.
- Both agents may share blind spots: today author and reviewer are the same family of model. A
  different model can review through `REVIEW_MODEL` (ADR-017).

## Review date

Revisit when a second maintainer joins, or when a customer uses this repository, and not their own
copy, in a regulated process.
