import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
// @ts-expect-error: a CommonJS script, imported (not required) so Stryker can instrument it.
import declarationScript from '../scripts/pr-declaration.js';

/**
 * Every pull request says whether AI helped (ADR-015 extension, D10). What is pinned here: silence
 * is not an answer, "yes" names the tool and the parts, and "no" is refused when a commit in the
 * same pull request says an agent wrote it.
 */
const { answers, assessDeclaration, render } = declarationScript;

const template = readFileSync(path.join(__dirname, '../.github/PULL_REQUEST_TEMPLATE.md'), 'utf8');
/** The template as a person would send it, with the three answers filled in. */
const filled = (help: string, tool = '', parts = '') =>
  template
    .replace(/^- AI help:.*$/m, `- AI help: ${help}`)
    .replace(/^- Tool:.*$/m, `- Tool: ${tool}`)
    .replace(/^- Parts:.*$/m, `- Parts: ${parts}`);

type Commit = { sha: string; message: string };
const assess = (body: string | null, commits: Commit[] = [], author = 'ivan') =>
  assessDeclaration({ author, body, commits });
const rules = (r: { problems: { rule: string }[] }) => r.problems.map((p) => p.rule);
const commit = (message: string): Commit => ({ sha: 'abcdef1234567890', message });

describe('pr:declaration: silence is not an answer', () => {
  it('fails the untouched template, an empty description and none at all', () => {
    for (const body of [template, '', null, 'Fixes a bug.']) {
      const r = assess(body);
      expect(rules(r)).toEqual(['missing']);
      expect(r.help).toBeNull();
    }
  });

  it('fails an answer that is neither yes nor no', () => {
    for (const a of ['maybe', 'some', 'nothing much', 'yesterday'])
      expect(rules(assess(filled(a)))).toEqual(['missing']);
  });

  it('does not read an answer hidden in a comment, closed or not', () => {
    expect(rules(assess('<!-- AI help: no -->'))).toEqual(['missing']);
    expect(rules(assess('<!--\nAI help: no'))).toEqual(['missing']);
  });

  it('does not read a sentence that only mentions the question', () => {
    expect(rules(assess('The field AI help: no is new'))).toEqual(['missing']);
  });
});

describe('pr:declaration: a complete answer', () => {
  it('accepts no', () => {
    expect(assess(filled('no'))).toEqual({ help: 'no', tool: null, parts: null, problems: [] });
  });

  it('accepts yes with the tool and the parts', () => {
    expect(assess(filled('Yes', 'Claude Code (Opus 5.6)', 'the script and its tests'))).toEqual({
      help: 'yes',
      tool: 'Claude Code (Opus 5.6)',
      parts: 'the script and its tests',
      problems: [],
    });
  });

  it('reads the answer however it is written', () => {
    for (const body of ['AI help: no', '* **AI help:** No.', '- **AI help**: `no`', '  - ai HELP : NO, by hand\r\n']) {
      expect(assess(body)).toMatchObject({ help: 'no', problems: [] });
    }
  });

  it('asks for the tool and the parts when the answer is yes', () => {
    expect(rules(assess(filled('yes')))).toEqual(['incomplete', 'incomplete']);
    expect(assess(filled('yes', 'Copilot')).problems[0].detail).toContain('Parts:');
    expect(assess(filled('yes', '', 'all')).problems[0].detail).toContain('Tool:');
  });

  it('does not take a filler for an answer', () => {
    for (const f of ['-', 'n/a', 'NA', 'none', 'TBD', 'todo', '?', '…', 'unknown']) {
      expect(answers(`Tool: ${f}`, 'Tool')).toEqual([]);
    }
    expect(answers('Tool: Todoist helper', 'Tool')).toEqual(['Todoist helper']);
  });
});

describe('pr:declaration: answers that contradict', () => {
  it('fails two different answers, and accepts the same one twice', () => {
    expect(rules(assess('AI help: no\nAI help: yes'))).toEqual(['conflict']);
    expect(rules(assess('AI help: no\nAI help: No'))).toEqual([]);
  });

  it('fails "no" when a commit says an agent wrote it, and names the commit', () => {
    const agent = 'feat: x\n\nProvenance: agent=claude-code; input=plan; tool=claude-opus-5-6';
    const coauthor = 'feat: x\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>';
    for (const message of [agent, coauthor]) {
      const r = assess(filled('no'), [commit('fix: y\n\nProvenance: human'), commit(message)]);
      expect(rules(r)).toEqual(['conflict']);
      expect(r.problems[0].detail).toContain('abcdef1');
      expect(r.problems[0].detail).not.toContain('abcdef12');
    }
  });

  it('accepts "no" with a human co-author, and "yes" with an agent commit', () => {
    const human = commit('fix: y\n\nCo-Authored-By: Claudia Rossi <c@example.com>');
    expect(rules(assess(filled('no'), [human]))).toEqual([]);
    const agent = commit('x\n\nProvenance: agent=a; input=b; tool=c');
    expect(rules(assess(filled('yes', 'a', 'all'), [agent]))).toEqual([]);
  });
});

describe('pr:declaration: Dependabot', () => {
  it('declares itself through its account, and only through its account', () => {
    expect(assess(null, [], 'dependabot[bot]')).toMatchObject({ help: 'dependabot', problems: [] });
    expect(rules(assess('Opened by dependabot[bot]', [], 'dependabot'))).toEqual(['missing']);
  });
});

describe('pr:declaration: the summary', () => {
  it('says what was declared', () => {
    expect(render(assess(null, [], 'dependabot[bot]'))).toContain('Opened by Dependabot');
    expect(render(assess(filled('no')))).toBe('# AI help\n\n**No.**\n');
    expect(render(assess(filled('yes', 'Copilot', 'tests')))).toBe(
      '# AI help\n\n**Yes.** Tool: Copilot. Parts: tests.\n',
    );
  });

  it('lists each problem and how to fix it', () => {
    const md = render(assess(filled('yes')));
    expect(md).toContain('✗ 2 problem(s)');
    expect(md).toMatch(/- \*\*incomplete\*\*: .*Tool:/);
    expect(md).toContain('Edit the pull request description');
  });

  it('keeps Markdown from the description inert', () => {
    const md = render(assess(filled('yes', '[x](http://e.test) <img> a|b', 'p')));
    expect(md).toContain('\\[x\\](http://e.test) \\<img\\> a\\|b');
  });
});
