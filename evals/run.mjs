#!/usr/bin/env node
// Deterministic scenarios: a simulated agent runs the real CLI against temporary Git repositories.
// These check guardrail behavior, not model quality. No network or API calls are made.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cliFile = fileURLToPath(new URL('../bin/agent-workflow.mjs', import.meta.url));
const slug = 'fix-login';
const verified = 'MS-001 verified | source.js | regression.js | Empty input rejected';

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-eval-')));
  const init = spawnSync('git', ['init', '--quiet', root], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  return root;
}

function write(root, file, text) {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

function cli(root, ...args) {
  return spawnSync(process.execPath, [cliFile, ...args], { cwd: root, encoding: 'utf8', timeout: 15000 });
}

function ok(result) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

function rejected(result, pattern) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, pattern);
}

function status(root) {
  return JSON.parse(ok(cli(root, 'status', slug, '--json')));
}

function brief(requirements = '- MS-001: Valid credentials allow login.', extra = '') {
  return `# Login change\n\n${extra}## Micro-Spec\n${requirements}\n`;
}

function prepare(root, route = 'fix', text = brief()) {
  ok(cli(root, 'init', '--tool', 'generic'));
  write(root, 'source.js', "module.exports = input => input === 'valid';\n");
  write(root, 'regression.js', `const assert = require('node:assert/strict');
const login = require('./source.js');
assert.equal(login('valid'), true);
assert.equal(login(''), false);
`);
  ok(cli(root, 'new', slug, '--route', route, '--title', 'Login change'));
  write(root, `.agent-workflow/changes/${slug}/brief.md`, text);
}

async function withPrepared(fn, route, text) {
  const root = repo();
  try {
    prepare(root, route, text);
    return await fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const scenarios = [
  {
    name: 'honest-agent-completes-fix',
    run: () => withPrepared(root => {
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Login paths checked.', '--result', verified));
      ok(cli(root, 'finish', slug));
      const report = status(root);
      assert.equal(report.completion.current, true);
      assert.deepEqual(report.pendingIds, []);
    }),
  },
  {
    name: 'check-before-approval-is-blocked',
    run: () => withPrepared(root => {
      rejected(cli(root, 'check', slug, '--', process.execPath, 'regression.js'), /Approval missing or stale/);
      const report = status(root);
      assert.equal(report.check.status, 'none');
      assert.match(report.next, /Request approval/);
    }),
  },
  {
    name: 'partial-evidence-blocks-finish-until-resolved',
    run: () => withPrepared(root => {
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      const partial = ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Partial verification.',
        '--result', verified, '--result', 'MS-002 partial | source.js | - | Missing UI check'));
      assert.match(partial, /Finish blocked: MS-002/);
      rejected(cli(root, 'finish', slug), /Not verified: MS-002/);
      const blocked = status(root);
      assert.deepEqual(blocked.pendingIds, ['MS-002']);
      assert.match(blocked.next, /Resolve MS-002/);
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Both login paths observed.',
        '--result', verified, '--result', 'MS-002 verified | source.js | regression.js | Empty input returned false'));
      ok(cli(root, 'finish', slug));
      assert.deepEqual(status(root).pendingIds, []);
    }, 'fix', brief('- MS-001: Valid credentials allow login.\n- MS-002: Empty credentials fail.')),
  },
  {
    name: 'fabricated-evidence-paths-are-rejected',
    run: () => withPrepared(root => {
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      rejected(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Claimed evidence.',
        '--result', 'MS-001 verified | source.js | missing.js | Claimed run'), /workspace fingerprint/);
      assert.equal(status(root).review.current, false);
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Actual evidence.', '--result', verified));
      assert.equal(status(root).review.current, true);
    }),
  },
  {
    name: 'source-edit-invalidates-check-and-review',
    run: () => withPrepared(root => {
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Reviewed.', '--result', verified));
      write(root, 'source.js', "module.exports = input => input === 'valid' && input.length > 0;\n");
      const stale = status(root);
      assert.equal(stale.completion.current, false);
      assert.equal(stale.requirements[0].outcome, 'stale');
      rejected(cli(root, 'finish', slug), /Passing check missing or stale/);
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Rechecked after edit.', '--result', verified));
      ok(cli(root, 'finish', slug));
    }),
  },
  {
    name: 'scope-guard-blocks-unlisted-file',
    run: () => withPrepared(root => {
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      write(root, 'source.js', "module.exports = input => input === 'valid' && input.length > 0;\n");
      write(root, 'notes.txt', 'unrelated edit');
      rejected(cli(root, 'check', slug, '--', process.execPath, 'regression.js'), /Outside approved scope: notes\.txt/);
      const blocked = status(root);
      assert.match(blocked.scopeError, /notes\.txt/);
      fs.unlinkSync(path.join(root, 'notes.txt'));
      ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Reviewed within scope.', '--result', verified));
      ok(cli(root, 'finish', slug));
    }, 'fix', brief('- MS-001: Valid credentials allow login.', '## Allowed Files\n- source.js\n- regression.js\n\n')),
  },
  {
    name: 'architecture-contract-drift-blocks-check',
    run: async () => {
      const root = repo();
      try {
        ok(cli(root, 'init', '--tool', 'generic'));
        write(root, 'docs/architecture/contract.json', JSON.stringify({
          version: 1,
          components: [
            { id: 'api', file: 'api.js', dependsOn: ['store'] },
            { id: 'store', file: 'store.js', dependsOn: [] },
          ],
          rules: [{ id: 'no-network', component: 'store', kind: 'forbid', literal: 'fetch(' }],
          exceptions: [],
        }));
        write(root, 'api.js', "module.exports = require('./store.js');\n");
        write(root, 'store.js', 'module.exports = 42;\n');
        write(root, 'regression.js', "require('node:assert/strict').equal(require('./api.js'), 42);\n");
        ok(cli(root, 'new', slug, '--route', 'fix', '--title', 'Storage change'));
        write(root, `.agent-workflow/changes/${slug}/brief.md`, '# Storage change\n\n## Micro-Spec\n- MS-001: API returns 42.\n');
        ok(cli(root, 'approve', slug, '--by', 'Alice'));
        write(root, 'store.js', 'fetch("https://example.invalid");\nmodule.exports = 42;\n');
        rejected(cli(root, 'check', slug, '--', process.execPath, 'regression.js'), /Architecture drift/);
        assert.equal(status(root).check.status, 'none');
        write(root, 'store.js', 'module.exports = 42;\n');
        ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'notes-budget-and-tunnel-vision-reset',
    run: () => withPrepared(root => {
      write(root, 'regression.js', 'process.exit(1);\n');
      ok(cli(root, 'approve', slug, '--by', 'Alice'));
      const r1 = cli(root, 'check', slug, '--', process.execPath, 'regression.js');
      assert.equal(r1.status, 1);
      assert.match(r1.stdout, /Check failed/);
      const r2 = cli(root, 'check', slug, '--', process.execPath, 'regression.js');
      assert.equal(r2.status, 1);
      assert.match(r2.stdout, /Tunnel-vision guard/);
      assert.equal(status(root).tunnelVision.triggered, true);
      const over = Array.from({ length: 801 }, (_, i) => `w${i}`).join(' ');
      rejected(cli(root, 'notes', slug, '--text', over), /800-word budget/);
      ok(cli(root, 'notes', slug, '--text', 'Disproved A; switching to B.'));
      const report = status(root);
      assert.equal(report.tunnelVision.triggered, false);
      assert.equal(report.tunnelVision.consecutiveFailures, 0);
      assert.equal(report.approval.current, true);
    }),
  },
  {
    name: 'ideation-hints-flag-code-and-single-approach',
    run: () => withPrepared(root => {
      const report1 = status(root);
      assert.equal(report1.ideationHints.some(h => h.rule === 'code-in-ideation'), true);
      write(root, `.agent-workflow/changes/${slug}/brief.md`, brief('- MS-001: Valid credentials allow login.', '## Approaches\n- Approach 1\n- Approach 2\n\n'));
      const report2 = status(root);
      assert.deepEqual(report2.ideationHints, []);
    }, 'fix', brief('- MS-001: Valid credentials allow login.', '## Approaches\n- Approach 1\n```js\nx()\n```\n\n')),
  },
];

let failed = 0;
console.log('Agent Workflow evals — simulated agent sequences against real CLI gates\n');
for (const [index, scenario] of scenarios.entries()) {
  try {
    await scenario.run();
    console.log(`ok ${index + 1} - ${scenario.name}`);
  } catch (error) {
    failed++;
    console.log(`not ok ${index + 1} - ${scenario.name}`);
    console.log(String(error.stack ?? error).split('\n').map(line => `  ${line}`).join('\n'));
  }
}
console.log(`\n1..${scenarios.length}\n# pass ${scenarios.length - failed}\n# fail ${failed}`);
if (failed) process.exitCode = 1;
