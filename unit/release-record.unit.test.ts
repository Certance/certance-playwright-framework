import { describe, it, expect } from 'vitest';
// @ts-expect-error: a CommonJS script, imported (not required) so Stryker can instrument it.
import recordScript from '../scripts/release-record.js';

/**
 * The release record: every criterion is Met or Not met, with its evidence, and a missing fact is
 * Not met. What is pinned here is that nothing absent, failed or retried can read as Met.
 */
const { assessRelease, openRequirements, render } = recordScript;

type Row = { criterion: string; met: boolean; evidence: string };
const ok = (name: string) => ({ name, conclusion: 'success' });
const passed = (name: string, over = {}) => ({ name, status: 'passed', flaky: false, retries: 0, ...over });
const MATRIX = [
  '| Requirement | Title | Priority | Scenarios | Status |',
  '|---|---|---|---|---|',
  '| `REQ-A-001` | Money moves | critical | "Pays" | ✅ covered |',
  '| `REQ-A-002` | A label | normal | — | ❌ gap |',
].join('\n');
const good = () => ({
  required: ['Lint', 'Suite'],
  checks: [ok('Lint'), ok('Suite'), ok('Order independence (seed 101)'), ok('CodeQL (javascript-typescript)')],
  tests: [passed('signs in'), passed('pays')],
  matrix: MATRIX as string | null,
  quarantined: [] as object[],
  advisories: { critical: 0, high: 0 } as object | null,
  pulls: [{ reviewed: true, declared: true, person: true }],
});
const assess = (over = {}): Row[] => assessRelease({ ...good(), ...over });
/** The one criterion a changed fact turns to Not met, and its evidence. */
const onlyOpen = (over: object) => {
  const open = assess(over).filter((r) => !r.met);
  expect(open).toHaveLength(1);
  return open[0]!;
};

describe('release record: met', () => {
  it('meets every criterion when every fact is there and good', () => {
    const rows = assess();
    expect(rows).toHaveLength(10);
    expect(rows.filter((r) => !r.met)).toEqual([]);
    expect(rows[0]!.evidence).toBe('Lint, Suite');
    expect(rows[1]!.evidence).toBe('2 of 2 tests passed');
    expect(rows[2]!.evidence).toBe('None');
  });
});

describe('release record: a missing fact is Not met', () => {
  it('with no facts at all, nothing is met', () => {
    expect(assessRelease({}).filter((r: Row) => r.met)).toEqual([]);
  });

  it('a required check that is absent, or did not succeed, is named', () => {
    expect(onlyOpen({ required: ['Lint', 'Suite', 'Types'] }).evidence).toBe('Not passed or not found: Types');
    const checks = good().checks.map((c) => (c.name === 'Lint' ? { ...c, conclusion: 'skipped' } : c));
    expect(onlyOpen({ checks }).evidence).toContain('Lint');
  });

  it('the order check, the security scan and the audit must have run', () => {
    const without = (re: RegExp) => ({ checks: good().checks.filter((c) => !re.test(c.name)) });
    expect(onlyOpen(without(/^Order/)).evidence).toBe('Not run');
    expect(onlyOpen(without(/^CodeQL/)).evidence).toBe('Not run');
    expect(onlyOpen({ advisories: null }).evidence).toBe('npm audit gave no result');
    expect(onlyOpen({ matrix: null }).evidence).toBe('No requirement matrix found for this commit');
    expect(
      assess({ pulls: [] })
        .filter((r) => !r.met)
        .map((r) => r.evidence),
    ).toEqual(['None found', 'None found', 'None found']);
  });

  it('one failing seed fails the order criterion', () => {
    const bad = { name: 'Order independence (seed 202)', conclusion: 'failure' };
    expect(onlyOpen({ checks: [...good().checks, bad] }).evidence).toContain('seed 202): failure');
  });
});

describe('release record: the tests', () => {
  it('names a failed test, and one that passed only on retry', () => {
    const tests = [
      passed('a'),
      { name: 'b', status: 'failed' },
      passed('c', { flaky: true }),
      passed('d', { retries: 1 }),
    ];
    expect(onlyOpen({ tests }).evidence).toBe('Failed: b. Passed on retry: c; d');
  });

  it('names a skipped test, and a quarantined one with its owner and date', () => {
    expect(onlyOpen({ tests: [passed('a'), { name: 'b', status: 'skipped' }] }).evidence).toBe('Skipped: b');
    const quarantined = [{ file: 'x.feature', line: 9, owner: 'ivan', until: '2027-03-01' }];
    expect(onlyOpen({ quarantined }).evidence).toBe('Quarantined: x.feature:9, owner ivan, until 2027-03-01');
  });
});

describe('release record: requirements, advisories and reviews', () => {
  it('lists critical, high and unset requirements that are not covered, and leaves out the rest', () => {
    const matrix = `${MATRIX}\n| \`REQ-B-001\` | Pay \\| twice | high | "Pays" | ⚠️ failing |\n| \`REQ-B-002\` | New | unset | — | ❌ gap |`;
    expect(openRequirements(matrix).map((r: { id: string }) => r.id)).toEqual(['REQ-B-001', 'REQ-B-002']);
    expect(onlyOpen({ matrix }).evidence).toBe('REQ-B-001 (high): ⚠️ failing; REQ-B-002 (unset): ❌ gap');
    expect(openRequirements(null)).toEqual([]);
  });

  it('reads a priority as the matrix writes it when no person has decided it', () => {
    const rows = ['critical (proposed)', 'high (source)', 'unset (unset)', 'normal (proposed)', 'highest'].map(
      (p, i) => `| \`REQ-C-00${i}\` | T | ${p} | — | ❌ gap |`,
    );
    expect(openRequirements(rows.join('\n')).map((r: { priority: string }) => r.priority)).toEqual([
      'critical (proposed)',
      'high (source)',
      'unset (unset)',
    ]);
    expect(onlyOpen({ matrix: `${MATRIX}\n${rows[2]}` }).evidence).toBe('REQ-C-002 (unset (unset)): ❌ gap');
  });

  it('a critical or a high advisory is Not met', () => {
    expect(onlyOpen({ advisories: { critical: 1, high: 0 } }).evidence).toBe('npm audit: 1 critical, 0 high');
    expect(onlyOpen({ advisories: { critical: 0, high: 2 } }).evidence).toBe('npm audit: 0 critical, 2 high');
  });

  it('counts the pull requests that lack a review, an answer or a person, each on its own', () => {
    const full = { reviewed: true, declared: true, person: true };
    for (const key of ['reviewed', 'declared', 'person']) {
      const row = onlyOpen({ pulls: [full, { ...full, [key]: false }] });
      expect(row.evidence).toBe("1 of 2, Dependabot's left out");
    }
  });
});

describe('release record: the page', () => {
  const page = (rows: Row[]) =>
    render({ version: '1.1.0', sha: 'abc', date: '2026-12-29', runId: '7', runUrl: 'https://e.test/7', rows });

  it('names the commit, the run and the date, and counts what is met', () => {
    const md = page(assess());
    expect(md).toContain('## Release record 1.1.0');
    expect(md).toContain('Commit `abc`, pipeline run [7](https://e.test/7), record written 2026-12-29.');
    expect(md).toContain('**10 of 10 criteria are met.**');
    expect(md).not.toContain('Accepted by the maintainer');
  });

  it('repeats every open point as something the maintainer accepts by publishing', () => {
    const md = page(assess({ advisories: { critical: 1, high: 0 } }));
    expect(md).toContain('**9 of 10 criteria are met.**');
    expect(md).toContain('| **Not met** | npm audit: 1 critical, 0 high |');
    expect(md.split('Accepted by the maintainer')[1]).toContain('npm audit: 1 critical, 0 high');
  });

  it('keeps a test name inside its table cell', () => {
    const md = page([{ criterion: 'c', met: false, evidence: 'a | b\nc \\| d' }]);
    expect(md).toContain('| a \\| b c \\\\\\| d |');
  });
});
