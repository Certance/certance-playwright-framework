#!/usr/bin/env node
/**
 * `npm run pr:declaration`: every pull request says whether AI helped (ADR-015 extension, D10).
 *
 * The pull request template asks three things: AI help (yes or no), which tool, which parts.
 * This check fails the pull request when the answer is missing or incomplete, or when it says
 * "no" while a commit in the same pull request says an agent wrote it.
 *
 *   missing     no `AI help:` answer, or one that is neither yes nor no
 *   incomplete  "yes" without a tool, or without the parts
 *   conflict    two different answers, or "no" while a commit names an AI author
 *
 * A Dependabot pull request declares itself: GitHub sets its account, and nothing in the text can.
 *
 * It complements `npm run provenance`, which asks more (agent, input, tool version) of the commits
 * that change what the suite checks. The pull request text is data: it is matched, never run.
 */
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { parseProvenance } = require('./provenance.js');

const BOT = 'dependabot[bot]';
// Answers that fill the line without saying anything.
const EMPTY = /^(?:[-–—.…?]*|n\/?a|none|tbd|todo|unknown)$/i;
// A trailer that names a model as co-author, the way coding agents write it.
const AI_COAUTHOR = /^Co-Authored-By:.*\b(?:claude|copilot|codex|cursor|gemini|chatgpt)\b/im;

/** Every answer to one question: the text after `Label:` on its own line, comments removed. */
function answers(body, label) {
  const visible = String(body || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const line = new RegExp(`^\\s*(?:[-*]\\s+)?\\**${label}\\**\\s*:\\**(.*)$`, 'i');
  return visible
    .split(/\r?\n/)
    .map((l) => l.match(line))
    .filter(Boolean)
    .map((m) => m[1].replace(/[*_`]/g, '').trim())
    .filter((a) => !EMPTY.test(a));
}

/** 'yes', 'no' or null: the first word decides, so "yes, for the tests" is an answer. */
function yesOrNo(answer) {
  const m = answer.match(/^(yes|no)\b/i);
  return m ? m[1].toLowerCase() : null;
}

/** Whether a commit message itself says an AI wrote it. */
const byAgent = (message) => parseProvenance(message)?.kind === 'agent' || AI_COAUTHOR.test(message);

/**
 * pr: { author, body, commits: [{ sha, message }] }.
 * Returns { help: 'yes' | 'no' | 'dependabot' | null, tool, parts, problems: [{ rule, detail }] }.
 */
function assessDeclaration({ author, body, commits = [] }) {
  if (author === BOT) return { help: 'dependabot', tool: 'Dependabot', parts: 'all', problems: [] };
  const problems = [];
  const problem = (rule, detail) => problems.push({ rule, detail });
  const given = [...new Set(answers(body, 'AI help').map(yesOrNo))];
  const tool = answers(body, 'Tool')[0] || null;
  const parts = answers(body, 'Parts')[0] || null;
  const help = given.length === 1 ? given[0] : null;
  if (given.length > 1) problem('conflict', 'the description answers "AI help" more than once, differently');
  else if (help === null) problem('missing', 'answer "AI help:" with yes or no in the pull request description');
  if (help === 'yes') {
    if (!tool) problem('incomplete', 'AI help is yes, and "Tool:" does not say which');
    if (!parts) problem('incomplete', 'AI help is yes, and "Parts:" does not say what it wrote');
  }
  if (help === 'no') {
    const agent = commits.filter((c) => byAgent(c.message)).map((c) => c.sha.slice(0, 7));
    if (agent.length) problem('conflict', `AI help is no, and these commits name an AI author: ${agent.join(', ')}`);
  }
  return { help, tool, parts, problems };
}

const cell = (s) =>
  String(s)
    .replace(/[\u0000-\u001F]+/g, ' ')
    .replace(/[\\`|<>[\]]/g, (c) => `\\${c}`);

function render({ help, tool, parts, problems }) {
  let md = '# AI help\n\n';
  if (help === 'dependabot') return md + 'Opened by Dependabot, which declares itself through its account.\n';
  if (!problems.length) {
    return md + (help === 'yes' ? `**Yes.** Tool: ${cell(tool)}. Parts: ${cell(parts)}.\n` : '**No.**\n');
  }
  md += `✗ ${problems.length} problem(s)\n\n`;
  for (const p of problems) md += `- **${p.rule}**: ${cell(p.detail)}\n`;
  md += '\nEdit the pull request description, and this check runs again. Spelling fixes, name completion\n';
  md += 'and mechanical renames do not count as AI help; anything a tool wrote or restructured does.\n';
  return md;
}

module.exports = { answers, assessDeclaration, render };

// Stryker disable all: file and git I/O, exercised by the CI step; the decisions above are unit-tested.
function commitsBetween(base, head) {
  const out = execFileSync('git', ['log', '--no-merges', '--format=%H%x00%B%x01', `${base}..${head}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split('\x01')
    .map((c) => c.trim().split('\0'))
    .filter(([sha]) => sha)
    .map(([sha, message]) => ({ sha, message: message || '' }));
}

function main() {
  const event = process.env.GITHUB_EVENT_PATH;
  const pr = event && fs.existsSync(event) ? JSON.parse(fs.readFileSync(event, 'utf8')).pull_request : null;
  if (!pr) {
    console.error('pr:declaration reads a GitHub pull request event (GITHUB_EVENT_PATH); there is none here.');
    process.exit(1);
  }
  const result = assessDeclaration({
    author: pr.user.login,
    body: pr.body,
    commits: commitsBetween(pr.base.sha, pr.head.sha),
  });
  const md = render(result);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  (result.problems.length ? console.error : console.log)(md.trimEnd());
  if (result.problems.length) process.exit(1);
}

if (require.main === module) main();
