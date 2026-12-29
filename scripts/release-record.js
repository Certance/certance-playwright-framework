#!/usr/bin/env node
/**
 * The release record (The Certance Standard, 14.1.4): what was checked on the exact commit that is
 * released, and what was not. Run by `.github/workflows/release.yml`, which gathers the facts from
 * the pipeline run on that commit and attaches this record to a draft release. A person publishes.
 *
 * Every criterion is Met or Not met, with its evidence. A fact that is missing is Not met: a
 * record never fills a gap with an assumption. Criteria that are Not met do not stop the draft.
 * They are the maintainer's to accept, in writing, before publishing.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ORDER = /^Order independence \(seed \d+\)$/;
const SCAN = /^CodeQL \(/;
const cell = (s) =>
  String(s)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');

/** Names of the checks in `wanted` that did not succeed on the commit; a missing one counts. */
const notPassed = (checks, wanted) =>
  wanted.filter((name) => !checks.some((c) => c.name === name && c.conclusion === 'success'));

/**
 * The rows of the requirement matrix that are critical, high or unset and not covered. The priority
 * may carry where it came from, as requirements-coverage.js writes it: `critical (proposed)`.
 */
function openRequirements(matrix) {
  return String(matrix || '')
    .split('\n')
    .map((l) => l.match(/^\| `([^`]+)` \| (.*?) \| ((?:critical|high|unset)\b[^|]*?) \| .* \| (.*?) \|$/))
    .filter((m) => m && !/ covered$/.test(m[4]))
    .map((m) => ({ id: m[1], title: m[2], priority: m[3], status: m[4] }));
}

/**
 * facts: { required: string[], checks: [{ name, conclusion }], tests: [{ name, status, flaky, retries }] | null,
 *          matrix: string | null, quarantined: [{ file, line, owner, until }],
 *          advisories: { critical, high } | null, pulls: [{ reviewed, declared, person }] }.
 * `required` names the checks that must have passed; the pipeline that calls this knows them.
 * Returns [{ criterion, met, evidence }].
 */
function assessRelease({ required = [], checks = [], tests, matrix, quarantined = [], advisories, pulls = [] }) {
  const rows = [];
  const row = (criterion, met, evidence) => rows.push({ criterion, met: Boolean(met), evidence });
  const missing = notPassed(checks, required);
  row(
    'Lint, types, unit and mutation tests and the full suite passed on this commit',
    required.length > 0 && !missing.length,
    missing.length ? `Not passed or not found: ${missing.join(', ')}` : required.join(', ') || 'No checks named',
  );

  const failed = (tests || []).filter((t) => t.status === 'failed');
  const retried = (tests || []).filter((t) => t.status !== 'failed' && (t.flaky || t.retries > 0));
  const skipped = (tests || []).filter((t) => ['skipped', 'pending'].includes(t.status));
  const names = (list) => list.map((t) => t.name).join('; ');
  row(
    'Every test in the gating run passed on its first attempt',
    tests && tests.length && !failed.length && !retried.length,
    !tests || !tests.length
      ? 'No test results found for this commit'
      : failed.length || retried.length
        ? `Failed: ${names(failed) || 'none'}. Passed on retry: ${names(retried) || 'none'}`
        : `${tests.filter((t) => t.status === 'passed').length} of ${tests.length} tests passed`,
  );
  row(
    'No test is skipped or in quarantine',
    tests && !skipped.length && !quarantined.length,
    [
      !tests && 'No test results found for this commit',
      skipped.length && `Skipped: ${names(skipped)}`,
      ...quarantined.map((q) => `Quarantined: ${q.file}:${q.line}, owner ${q.owner}, until ${q.until}`),
    ]
      .filter(Boolean)
      .join('. ') || 'None',
  );

  const seeds = checks.filter((c) => ORDER.test(c.name));
  const seedsOk = seeds.length > 0 && seeds.every((c) => c.conclusion === 'success');
  row('The suite passes in any order', seedsOk, seeds.map((c) => `${c.name}: ${c.conclusion}`).join('; ') || 'Not run');

  const open = openRequirements(matrix);
  row(
    'Every critical and high requirement is covered by a test that asserts',
    matrix && !open.length,
    !matrix
      ? 'No requirement matrix found for this commit'
      : open.map((r) => `${r.id} (${r.priority}): ${r.status}`).join('; ') || 'See the attached matrix',
  );

  const scans = checks.filter((c) => SCAN.test(c.name));
  row(
    'The code security scan passed',
    scans.length > 0 && scans.every((c) => c.conclusion === 'success'),
    scans.map((c) => `${c.name}: ${c.conclusion}`).join('; ') || 'Not run',
  );
  row(
    'No known critical or high vulnerability in the dependencies',
    advisories && advisories.critical === 0 && advisories.high === 0,
    advisories ? `npm audit: ${advisories.critical} critical, ${advisories.high} high` : 'npm audit gave no result',
  );

  const share = (key) => `${pulls.filter((p) => p[key]).length} of ${pulls.length}, Dependabot's left out`;
  const everyPull = (criterion, key) =>
    row(criterion, pulls.length > 0 && pulls.every((p) => p[key]), pulls.length ? share(key) : 'None found');
  everyPull('Every pull request was reviewed by the reviewer agent (ADR-017)', 'reviewed');
  everyPull('Every pull request says whether AI helped (ADR-015)', 'declared');
  everyPull('Every pull request was approved by a second person (ADR-019)', 'person');
  return rows;
}

function render({ version, sha, date, runId, runUrl, rows }) {
  const open = rows.filter((r) => !r.met);
  let md = `## Release record ${version}\n\n`;
  md += `Commit \`${sha}\`, pipeline run [${runId}](${runUrl}), record written ${date}.\n\n`;
  md += `**${rows.length - open.length} of ${rows.length} criteria are met.** `;
  md += 'A criterion without evidence is Not met.\n\n| Criterion | Result | Evidence |\n|---|---|---|\n';
  for (const r of rows) md += `| ${cell(r.criterion)} | ${r.met ? 'Met' : '**Not met**'} | ${cell(r.evidence)} |\n`;
  if (open.length) {
    md += '\n### Accepted by the maintainer on publishing\n\n';
    md += 'Publishing this release accepts these open points:\n\n';
    for (const r of open) md += `- ${r.criterion}: ${r.evidence}\n`;
  }
  return md;
}

module.exports = { assessRelease, openRequirements, render };

// Stryker disable all: git, npm and GitHub I/O, exercised by the release workflow; the decisions
// above are unit-tested.
const ROOT = path.join(__dirname, '..');
const DEPENDABOT = 'dependabot[bot]';
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const gh = (...args) => JSON.parse(sh('gh', ['api', '--paginate', '--slurp', ...args])).flat();
const readIf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

/** npm audit exits non-zero when it finds something, and still prints the report. */
function advisories() {
  let out;
  try {
    out = sh('npm', ['audit', '--json']);
  } catch (e) {
    out = e.stdout;
  }
  try {
    const { critical, high } = JSON.parse(out).metadata.vulnerabilities;
    return { critical, high };
  } catch {
    return null;
  }
}

/** The pull requests merged since the last release tag, read from the merge commits on this branch. */
function pullsSince(repo, tag) {
  const { assessDeclaration } = require('./pr-declaration.js');
  const subjects = sh('git', ['log', '--first-parent', '--format=%s', tag ? `${tag}..HEAD` : 'HEAD']).split('\n');
  const numbers = subjects.map((s) => s.match(/\(#(\d+)\)$/)?.[1]).filter(Boolean);
  return numbers
    .map((n) => JSON.parse(sh('gh', ['api', `repos/${repo}/pulls/${n}`])))
    .filter((pr) => pr.user.login !== DEPENDABOT)
    .map((pr) => {
      const reviews = gh(`repos/${repo}/pulls/${pr.number}/reviews`);
      const commits = gh(`repos/${repo}/pulls/${pr.number}/commits`).map((c) => ({
        sha: c.sha,
        message: c.commit.message,
      }));
      return {
        reviewed: reviews.some((r) => r.user?.login === 'github-actions[bot]' && /lens-code-reviewer/.test(r.body)),
        declared: assessDeclaration({ author: pr.user.login, body: pr.body, commits }).problems.length === 0,
        person: reviews.some(
          (r) => r.state === 'APPROVED' && r.user?.type === 'User' && r.user.login !== pr.user.login,
        ),
      };
    });
}

function main() {
  const { VERSION, GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, RUN_ID, EVIDENCE = 'release-evidence' } = process.env;
  if (!VERSION || !sha || !repo || !RUN_ID) {
    console.error('release-record needs VERSION, GITHUB_SHA, GITHUB_REPOSITORY and RUN_ID; see release.yml.');
    process.exit(1);
  }
  const { checkQuarantine } = require('./quarantine-check.js');
  const features = sh('git', ['ls-files', '*.feature', '*.spec.ts']).split('\n').filter(Boolean);
  const files = features.map((file) => ({ file, text: fs.readFileSync(path.join(ROOT, file), 'utf8') }));
  const date = new Date().toISOString().slice(0, 10);
  const ctrf = readIf(path.join(ROOT, EVIDENCE, 'test-results/ctrf-report.json'));
  let tag = null;
  try {
    tag = sh('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']).trim();
  } catch {
    /* the first release: every pull request counts */
  }
  const rows = assessRelease({
    required: (process.env.REQUIRED_CHECKS || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    checks: gh(`repos/${repo}/commits/${sha}/check-runs`).flatMap((p) => p.check_runs ?? p),
    tests: ctrf && JSON.parse(ctrf).results.tests,
    matrix: readIf(path.join(ROOT, EVIDENCE, 'requirements-coverage/requirements-coverage.md')),
    quarantined: checkQuarantine(files, date).entries,
    advisories: advisories(),
    pulls: pullsSince(repo, tag),
  });
  const runUrl = `https://github.com/${repo}/actions/runs/${RUN_ID}`;
  fs.writeFileSync(
    path.join(ROOT, 'release-record.md'),
    render({ version: VERSION, sha, date, runId: RUN_ID, runUrl, rows }),
  );
  console.log(`release-record.md: ${rows.filter((r) => r.met).length} of ${rows.length} criteria met.`);
}

if (require.main === module) main();
