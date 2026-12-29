/**
 * The reviewer agent: how it is run, and what counts as its answer (ADR-017).
 *
 * Used by `npm run review:pr`, which reviews a pull request, and by `npm run eval:reviewer`, which
 * measures the same agent, with the same settings, on changes whose right answer is known.
 *
 *   - The model and the effort are fixed here, and an answer from another model is refused.
 *   - The change is split into parts it can read to the end. Each part closes with a code that
 *     exists nowhere else, and an answer that does not return every code is refused.
 *   - It looks LOOKS times, each in a fresh context that knows nothing of the other. The findings
 *     are combined, so one blocking finding in either look blocks the merge.
 *
 * A look that did not run, or whose answer is refused, fails the review. It is never a pass.
 */
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { readAgentRun } = require('./eval-healer.js');

const AGENT = 'lens-code-reviewer';
const MODEL = process.env.REVIEW_MODEL || 'claude-opus-5-6';
const EFFORT = process.env.REVIEW_EFFORT || 'high';
const LOOKS = 2;
// Claude Code's Read tool returns at most 25,000 tokens a call and cuts a very long line, so a part
// stays well under the first limit and a line under the second.
const PART = 50_000;
const LINE = 1_500;
// Past this, a change is not reviewed in one go: it is split, or a person reads it.
const LIMIT = 300_000;
const SEVERITIES = ['blocking', 'advisory'];

/** The diff without the sections of generated lock files: { diff, left: string[] }. */
function withoutLockFiles(diff) {
  const left = [];
  const kept = String(diff)
    .split(/^(?=diff --git )/m)
    .filter((section) => {
      const file = section.match(/^diff --git a\/(\S*package-lock\.json) /)?.[1];
      if (file) left.push(file);
      return !file;
    });
  return { diff: kept.join(''), left };
}

/** The diff as the reviewer gets it: { ok, diff, left } or { ok: false, error }. Never cut short. */
function fitDiff(diff, limit = LIMIT) {
  if (diff.length <= limit) return { ok: true, diff, left: [] };
  const small = withoutLockFiles(diff);
  if (small.diff.length <= limit) return { ok: true, ...small };
  return {
    ok: false,
    error: `the change is ${small.diff.length} characters, and the reviewer reads at most ${limit}. Split it, or read it yourself (ADR-017)`,
  };
}

/** Break a line the Read tool would cut, and mark each continuation. */
function wrap(line, max = LINE) {
  if (line.length <= max) return [line];
  const out = [];
  for (let i = 0; i < line.length; i += max) out.push((i ? '↪ ' : '') + line.slice(i, i + max));
  return out;
}

/** The context in parts, each closing with its reading code: [{ text, code }]. */
function splitContext(md, { size = PART, code = () => randomBytes(4).toString('hex') } = {}) {
  const parts = [[]];
  let length = 0;
  for (const line of String(md)
    .split('\n')
    .flatMap((l) => wrap(l))) {
    if (length + line.length + 1 > size && length) {
      parts.push([]);
      length = 0;
    }
    parts[parts.length - 1].push(line);
    length += line.length + 1;
  }
  return parts.map((lines, i) => {
    const c = code(i);
    return { text: `${lines.join('\n')}\n\nEnd of part ${i + 1} of ${parts.length}. Reading code: ${c}\n`, code: c };
  });
}

/** A model's name without its context-size suffix or its date, so that two forms of one id compare equal. */
const plain = (id) =>
  String(id)
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{8}$/, '');

/** The model that wrote the answer: the one with the most output. A run may use a small one beside it. */
function answeredBy(modelUsage) {
  const [top] = Object.entries(modelUsage || {}).sort((a, b) => (b[1].outputTokens || 0) - (a[1].outputTokens || 0));
  return top ? plain(top[0]) : null;
}

/**
 * The agent's answer, from the last fenced json block.
 * Returns { ok: true, summary, findings, read } or { ok: false, error }.
 */
function parseVerdict(text) {
  const blocks = [...String(text).matchAll(/```json\s*\n([\s\S]*?)\n```/g)];
  if (!blocks.length) return { ok: false, error: 'the reviewer gave no json verdict block' };
  let v;
  try {
    v = JSON.parse(blocks[blocks.length - 1][1]);
  } catch (e) {
    return { ok: false, error: `the verdict block is not valid JSON: ${e.message}` };
  }
  if (typeof v?.summary !== 'string' || !v.summary.trim()) return { ok: false, error: 'the verdict has no summary' };
  if (!Array.isArray(v.findings)) return { ok: false, error: 'the verdict has no findings list' };
  const findings = [];
  for (const [i, f] of v.findings.entries()) {
    if (!SEVERITIES.includes(f?.severity)) return { ok: false, error: `finding ${i + 1} has no valid severity` };
    if (typeof f.issue !== 'string' || !f.issue.trim()) return { ok: false, error: `finding ${i + 1} has no issue` };
    findings.push({
      severity: f.severity,
      file: typeof f.file === 'string' ? f.file : '',
      line: Number.isInteger(f.line) ? f.line : null,
      rule: typeof f.rule === 'string' && f.rule ? f.rule : 'other',
      issue: f.issue.trim(),
      fix: typeof f.fix === 'string' ? f.fix.trim() : '',
    });
  }
  const read = Array.isArray(v.read) ? v.read.map(String) : [];
  return { ok: true, summary: v.summary.trim(), findings, read };
}

/**
 * One look, from what the headless run printed. `retry` marks an answer that came, in a form that
 * cannot be used: worth asking once more. A run that failed, or another model, is not.
 */
function readLook(run, { codes, model = MODEL }) {
  const r = readAgentRun(run);
  if (!r.ok) return { ok: false, error: r.error };
  const out = JSON.parse(run.stdout);
  const by = answeredBy(out.modelUsage);
  if (by !== plain(model))
    return { ok: false, error: `${by || 'an unnamed model'} answered, and the review asks for ${model}` };
  const v = parseVerdict(out.result);
  if (!v.ok) return { ok: false, retry: true, error: v.error };
  const unread = codes.filter((c) => !v.read.includes(c)).length;
  if (unread)
    return {
      ok: false,
      retry: true,
      error: `the reviewer did not read ${unread} of ${codes.length} part(s) to the end`,
    };
  return { ok: true, summary: v.summary, findings: v.findings, cost: r.cost || 0, model: by };
}

/** The verdict follows from the findings: any blocking one requests changes. */
function decide(findings) {
  if (findings.some((f) => f.severity === 'blocking')) return 'request_changes';
  return findings.length ? 'comment' : 'approve';
}

/** The same finding in two looks: same file, same rule, and lines next to each other. */
const same = (a, b) =>
  a.file !== '' &&
  a.file === b.file &&
  a.rule === b.rule &&
  a.line !== null &&
  b.line !== null &&
  Math.abs(a.line - b.line) <= 3;

/**
 * The looks as one review. Findings are combined, never averaged out: one that a single look made
 * keeps its severity, and one that two looks made keeps the higher.
 */
function combine(looks) {
  const findings = [];
  for (const [i, look] of looks.entries()) {
    for (const f of look.findings) {
      const known = findings.find((k) => !k.looks.includes(i + 1) && same(k, f));
      if (!known) findings.push({ ...f, looks: [i + 1] });
      else {
        const higher = f.severity === 'blocking' && known.severity !== 'blocking' ? f : known;
        Object.assign(known, higher, { looks: [...known.looks, i + 1] });
      }
    }
  }
  const first = looks.find((l) => decide(l.findings) === 'request_changes') || looks[0];
  return { summary: first.summary, findings, cost: looks.reduce((sum, l) => sum + l.cost, 0) };
}

/** Whether a text carries the value of a secret this process holds. Such a text is never posted. */
function leaksSecret(text, env) {
  return Object.entries(env).some(
    ([k, v]) =>
      /TOKEN|KEY|SECRET|PASSWORD/i.test(k) && typeof v === 'string' && v.length >= 12 && String(text).includes(v),
  );
}

module.exports = {
  AGENT,
  MODEL,
  EFFORT,
  LOOKS,
  SEVERITIES,
  fitDiff,
  splitContext,
  answeredBy,
  parseVerdict,
  readLook,
  decide,
  combine,
  leaksSecret,
  runReview,
};

// Stryker disable all: the headless agent; what it prints is judged by the functions above.
/**
 * What the agent may see of the environment: enough to start and sign in. The GitHub token is left out.
 */
function agentEnv() {
  const keep = [
    'PATH',
    'HOME',
    'LANG',
    'TMPDIR',
    'HTTPS_PROXY',
    'NODE_EXTRA_CA_CERTS',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'ANTHROPIC_API_KEY',
  ];
  return Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
}

function ask({ rules, tree, brief, prompt }) {
  // --restricted: no shell and no web, no settings or hooks from any checkout, and the file tools
  // reach only the two folders named here. The brief is passed as text, so it is the one from `rules`.
  const args = ['-p', prompt, '--restricted', '--strict-mcp-config', '--no-session-persistence'];
  args.push(
    '--agents',
    JSON.stringify({
      [AGENT]: { description: 'Reviews one pull request.', prompt: brief, tools: ['Read', 'Grep', 'Glob'] },
    }),
  );
  args.push('--agent', AGENT, '--tools', 'Read,Grep,Glob', '--allowedTools', 'Read,Grep,Glob');
  args.push('--model', MODEL, '--effort', EFFORT, '--output-format', 'json');
  if (tree !== rules) args.push('--add-dir', tree);
  return new Promise((resolve) => {
    const child = spawn('claude', args, {
      cwd: rules,
      env: agentEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20 * 60_000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => resolve({ status: 1, stdout, stderr: String(e.message) }));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/**
 * Review one change. `rules`: the checkout whose brief is followed; `tree`: the change's files;
 * `files`: the context parts, relative to `rules`; `codes`: their reading codes. `own`: the rules
 * are the pull request's, not main's, and the agent has to know it.
 * Returns { ok, looks: [...] } or { ok: false, error }.
 */
async function runReview({ rules, tree, files, codes, brief, own = false }) {
  const beside = own
    ? 'Your working directory is another copy of the same commit: main does not have these rules yet. Take every old value from the diff.'
    : 'Your working directory is main: the rules you follow, and the old version of each file.';
  const prompt = [
    `Review the pull request described in ${files.join(', ')}. Read every part to its end.`,
    tree === rules
      ? "The pull request's files are in your working directory."
      : `The pull request's files, at its head, are in ${tree}. ${beside}`,
    'Follow your brief, and end with the json verdict block.',
  ].join('\n');
  const look = async (attempt = 1) => {
    const r = readLook(await ask({ rules, tree, brief, prompt }), { codes });
    return !r.ok && r.retry && attempt < 2 ? look(attempt + 1) : r;
  };
  const looks = await Promise.all(Array.from({ length: LOOKS }, () => look()));
  const failed = looks.find((l) => !l.ok);
  return failed ? { ok: false, error: failed.error } : { ok: true, looks };
}
// Stryker restore all
