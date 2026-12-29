import { describe, it, expect } from 'vitest';
// @ts-expect-error: a CommonJS script, imported (not required) so Stryker can instrument it.
import reviewerScript from '../scripts/reviewer.js';

/**
 * How the reviewer agent is run (ADR-017 extension). What is pinned here: a change is never cut
 * short, an answer counts only from the model asked for and with every part read, and one blocking
 * finding in either look survives into the review.
 */
const { MODEL, fitDiff, splitContext, answeredBy, readLook, decide, combine, leaksSecret } = reviewerScript;

const section = (file: string, size: number) => `diff --git a/${file} b/${file}\n${'x'.repeat(size)}\n`;

describe('reviewer: a change is read whole, or not reviewed', () => {
  it('passes a change that fits as it is, up to the limit', () => {
    const diff = section('scripts/a.js', 50);
    expect(fitDiff(diff, diff.length)).toEqual({ ok: true, diff, left: [] });
  });

  it('leaves out generated lock files only when the change does not fit, and says so', () => {
    const code = section('scripts/a.js', 50);
    const lock = section('package-lock.json', 500);
    const after = section('unit/b.test.ts', 20);
    expect(fitDiff(code + lock + after, 200)).toEqual({ ok: true, diff: code + after, left: ['package-lock.json'] });
    expect(fitDiff(code + lock, 5000).left).toEqual([]);
  });

  it('refuses a change that is still too long, with its size', () => {
    const r = fitDiff(section('scripts/a.js', 400), 200);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/is 4\d\d characters, and the reviewer reads at most 200/);
  });
});

describe('reviewer: the parts and their reading codes', () => {
  const codes = (i: number) => `code${i}`;

  it('keeps a short context in one part, closed by its code', () => {
    const parts = splitContext('one\ntwo', { code: codes });
    expect(parts).toEqual([{ text: 'one\ntwo\n\nEnd of part 1 of 1. Reading code: code0\n', code: 'code0' }]);
  });

  it('splits at line ends, loses nothing, and never exceeds the size', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i} ${'y'.repeat(i)}`);
    const parts = splitContext(lines.join('\n'), { size: 120, code: codes });
    expect(parts.length).toBeGreaterThan(5);
    const bodies = parts.map((p: { text: string }) => p.text.split('\n\nEnd of part')[0]!);
    expect(bodies.join('\n')).toBe(lines.join('\n'));
    for (const b of bodies) expect(b.length).toBeLessThanOrEqual(120);
    expect(parts.at(-1).text).toContain(
      `End of part ${parts.length} of ${parts.length}. Reading code: code${parts.length - 1}`,
    );
  });

  it('breaks a line the Read tool would cut, and marks where it continues', () => {
    const [part] = splitContext('z'.repeat(3200), { code: codes });
    const lines = part.text.split('\n').slice(0, 3);
    expect(lines.map((l: string) => l.length)).toEqual([1500, 1502, 202]);
    expect(lines[1].startsWith('↪ z')).toBe(true);
  });

  it('gives every part a code of its own that cannot be guessed', () => {
    const parts = splitContext('a\n'.repeat(400), { size: 100 });
    const all = parts.map((p: { code: string }) => p.code);
    expect(new Set(all).size).toBe(all.length);
    for (const c of all) expect(c).toMatch(/^[0-9a-f]{8}$/);
  });
});

/** What a headless run prints, with an answer from the agent. */
const answer = (v: object) => `Done.\n\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\``;
const printed = (over: object = {}) => ({
  status: 0,
  stderr: '',
  stdout: JSON.stringify({
    subtype: 'success',
    result: answer({ read: ['c1', 'c2'], summary: 'Fine.', findings: [] }),
    total_cost_usd: 0.5,
    modelUsage: { [MODEL]: { outputTokens: 900 }, 'claude-haiku-5-5': { outputTokens: 40 } },
    ...over,
  }),
});
const look = (over?: object) => readLook(printed(over), { codes: ['c1', 'c2'] });

describe('reviewer: what counts as an answer', () => {
  it('takes a complete answer from the model asked for', () => {
    expect(look()).toEqual({ ok: true, summary: 'Fine.', findings: [], cost: 0.5, model: MODEL });
  });

  it('names the model that wrote the answer, whatever form its id has', () => {
    expect(answeredBy({ 'claude-opus-5-6[1m]': { outputTokens: 5 } })).toBe('claude-opus-5-6');
    expect(answeredBy({ 'claude-opus-5-6-20261101': { outputTokens: 5 }, b: { outputTokens: 1 } })).toBe(
      'claude-opus-5-6',
    );
    expect(answeredBy({ a: {}, b: { outputTokens: 1 } })).toBe('b');
    expect(answeredBy(undefined)).toBeNull();
  });

  it('takes a model asked for by its dated id', () => {
    const dated = readLook(printed(), { codes: ['c1', 'c2'], model: `${MODEL}-20261101` });
    expect(dated).toMatchObject({ ok: true, model: MODEL });
  });

  it('refuses another model, or none named, and does not ask again', () => {
    const other = look({ modelUsage: { 'claude-opus-5': { outputTokens: 9 } } });
    expect(other).toMatchObject({ ok: false, error: `claude-opus-5 answered, and the review asks for ${MODEL}` });
    expect(other.retry).toBeUndefined();
    expect(look({ modelUsage: {} }).error).toContain('an unnamed model answered');
  });

  it('refuses an answer that did not read every part, and asks again', () => {
    const r = look({ result: answer({ read: ['c1'], summary: 'Fine.', findings: [] }) });
    expect(r).toEqual({ ok: false, retry: true, error: 'the reviewer did not read 1 of 2 part(s) to the end' });
    expect(look({ result: answer({ summary: 'Fine.', findings: [] }) }).error).toContain('2 of 2');
  });

  it('refuses an answer without a verdict, and asks again', () => {
    expect(look({ result: 'Looks good!' })).toMatchObject({ ok: false, retry: true });
  });

  it('a run that failed is not an answer, and is not repeated', () => {
    const r = readLook({ status: 1, stdout: '', stderr: 'Invalid API key' }, { codes: [] });
    expect(r).toEqual({ ok: false, error: 'Invalid API key' });
  });
});

const f = (severity: string, over: object = {}) => ({
  severity,
  file: 'a.ts',
  line: 10,
  rule: 'bug',
  issue: 'x',
  fix: '',
  ...over,
});
const seen = (findings: object[], summary = 's') => ({ summary, findings, cost: 0.25 });

describe('reviewer: two looks, one review', () => {
  it('a blocking finding that only one look made still blocks', () => {
    const r = combine([seen([], 'All good.'), seen([f('blocking')], 'A crash.')]);
    expect(decide(r.findings)).toBe('request_changes');
    expect(r.findings).toEqual([{ ...f('blocking'), looks: [2] }]);
    expect(r.summary).toBe('A crash.');
    expect(r.cost).toBe(0.5);
  });

  it('counts the same finding once, and keeps the higher severity', () => {
    const r = combine([seen([f('advisory')]), seen([f('blocking', { line: 13, issue: 'y' })])]);
    expect(r.findings).toEqual([{ ...f('blocking', { line: 13, issue: 'y' }), looks: [1, 2] }]);
    const kept = combine([seen([f('blocking')]), seen([f('advisory', { issue: 'y' })])]);
    expect(kept.findings).toEqual([{ ...f('blocking'), looks: [1, 2] }]);
  });

  it('keeps findings apart when the file, the rule or the place differs, or the place is unknown', () => {
    for (const over of [{ file: 'b.ts' }, { rule: 'secret' }, { line: 14 }, { line: null }]) {
      expect(combine([seen([f('blocking')]), seen([f('blocking', over)])]).findings).toHaveLength(2);
    }
    const whole = f('blocking', { file: '' });
    expect(combine([seen([whole]), seen([whole])]).findings).toHaveLength(2);
  });

  it('never merges two findings of the same look', () => {
    expect(combine([seen([f('blocking'), f('blocking', { line: 11 })]), seen([])]).findings).toHaveLength(2);
  });

  it('two clean looks approve, with the first summary', () => {
    const r = combine([seen([], 'one'), seen([], 'two')]);
    expect([decide(r.findings), r.summary]).toEqual(['approve', 'one']);
  });
});

describe('reviewer: a secret is never posted', () => {
  it('finds the value of a token or a key in the text', () => {
    const env = { GH_TOKEN: 'ghs_0123456789', ANTHROPIC_API_KEY: 'abcdef123456', PATH: '/usr/local/bin:/usr/bin' };
    expect(leaksSecret('the token is ghs_0123456789.', env)).toBe(true);
    expect(leaksSecret('abcdef123456', env)).toBe(true);
    expect(leaksSecret('see /usr/local/bin:/usr/bin', env)).toBe(false);
    expect(leaksSecret('nothing here', { MY_KEY: 'here', EMPTY_TOKEN: '' })).toBe(false);
  });
});
