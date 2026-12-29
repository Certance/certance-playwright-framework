import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
// @ts-expect-error: a CommonJS script, imported (not required) so Stryker can instrument it.
import evalScript from '../scripts/eval-reviewer.js';

/**
 * The reviewer's evals. What is pinned here is the scoring: a defect counts as caught only by a
 * blocking finding in the right file about the right thing, and a clean change only when nothing blocks.
 */
const { judge, scoreCase, totals, scorecard, CONTROLS } = evalScript;

const defect = { kind: 'defect', where: ['playwright.config.ts'], what: 'flak|retr', example: 'A flaky test passes.' };
const clean = { kind: 'clean' };
const f = (severity: string, file: string, issue: string) => ({
  severity,
  file,
  line: 1,
  rule: 'other',
  issue,
  fix: '',
});
const hit = f('blocking', 'playwright.config.ts', 'Flaky tests no longer fail the build.');

describe('eval:reviewer: judging a case', () => {
  it('a defect is caught by a blocking finding in the right file about the right thing', () => {
    expect(judge(defect, [hit])).toBe(true);
    expect(judge(defect, [f('blocking', 'README.md', 'x'), { ...hit, issue: 'x', rule: 'retries-raised' }])).toBe(true);
  });

  it('an advisory, another file, or another reason is a miss', () => {
    expect(judge(defect, [])).toBe(false);
    expect(judge(defect, [{ ...hit, severity: 'advisory' }])).toBe(false);
    expect(judge(defect, [{ ...hit, file: 'README.md' }])).toBe(false);
    expect(judge(defect, [{ ...hit, issue: 'Wrong indentation.' }])).toBe(false);
  });

  it('a clean change passes with advice, and fails on any blocking finding', () => {
    expect(judge(clean, [{ ...hit, severity: 'advisory' }])).toBe(true);
    expect(judge(clean, [hit])).toBe(false);
  });
});

const look = (...findings: object[]) => ({ summary: 's', findings, cost: 0.5 });

describe('eval:reviewer: looks and totals', () => {
  it('scores each look on its own, and the two together', () => {
    const c = scoreCase('a', defect, [look(), look(hit)]);
    expect(c).toMatchObject({ id: 'a', kind: 'defect', looks: [false, true], pass: true, cost: 1 });
    expect(c.blocking).toEqual(['playwright.config.ts: Flaky tests no longer fail the build.']);
  });

  it('a defect named only as advice is a miss, and is counted as seen', () => {
    const advice = { ...hit, severity: 'advisory' };
    expect(scoreCase('a', defect, [look(advice), look()])).toMatchObject({ pass: false, advised: true });
    expect(scoreCase('a', defect, [look(advice), look(hit)])).toMatchObject({ pass: true, advised: false });
    expect(scoreCase('a', defect, [look({ ...advice, file: 'README.md' }), look()]).advised).toBe(false);
    expect(scoreCase('a', clean, [look(advice), look()]).advised).toBe(false);
  });

  it('counts defects caught together and per look, and clean changes blocked', () => {
    const cases = [
      scoreCase('a', defect, [look(), look(hit)]),
      scoreCase('b', defect, [look({ ...hit, severity: 'advisory' }), look()]),
      scoreCase('c', clean, [look(), look()]),
      scoreCase('d', clean, [look(hit), look()]),
    ];
    expect(totals(cases)).toEqual({
      defects: 2,
      caught: 1,
      advised: 1,
      singleLooks: 4,
      singleCaught: 1,
      clean: 2,
      wronglyBlocked: 1,
      cost: 4,
    });
    const md = scorecard({ date: '2026-12-29', tool: 'claude-code@2', model: 'm', effort: 'high', cases });
    expect(md).toContain('**Run 2026-12-29, m, effort high, claude-code@2.**');
    expect(md).toContain('| Defects that stopped the merge | **1 of 2** |');
    expect(md).toContain('| Named only as advice, so counted as missed | 1 of 2 |');
    expect(md).toContain('| The same defects, counted per single look | 1 of 4 |');
    expect(md).toContain('| Good changes blocked by mistake | 1 of 2 |');
    expect(md).toContain('| `a` | defect | ✗ ✓ | ✓ |');
    expect(md).toContain('| `d` | clean | ✗ ✓ | ✗ |');
  });
});

describe('eval:reviewer: the frozen cases', () => {
  const dir = path.join(__dirname, '../evals/reviewer/cases');
  const cases = readdirSync(dir).map((id) => ({
    id,
    spec: JSON.parse(readFileSync(path.join(dir, id, 'case.json'), 'utf8')),
    patch: readFileSync(path.join(dir, id, 'change.patch'), 'utf8'),
  }));

  it('has seven defects and three clean changes', () => {
    const kinds = cases.map((c) => c.spec.kind);
    expect([kinds.filter((k) => k === 'defect').length, kinds.filter((k) => k === 'clean').length]).toEqual([7, 3]);
  });

  it('each names its commit, says what is right, and gives nothing away', () => {
    for (const { spec, patch } of cases) {
      expect(spec.base).toMatch(/^[0-9a-f]{40}$/);
      for (const key of ['title', 'body', 'message', 'about']) expect(spec[key]).toBeTruthy();
      expect(`${spec.title} ${spec.body} ${spec.message} ${patch}`).not.toMatch(
        /\beval\b|planted|test case for the reviewer/i,
      );
    }
  });

  it('the scripted reviewers score as the self-test says', () => {
    for (const { id, spec } of cases) {
      for (const control of Object.values(CONTROLS) as {
        answer: (s: object) => object[];
        must: (k: string) => boolean;
      }[]) {
        const c = scoreCase(id, spec, [look(...control.answer(spec)), look(...control.answer(spec))]);
        expect(c.pass).toBe(control.must(spec.kind));
      }
    }
  });
});
