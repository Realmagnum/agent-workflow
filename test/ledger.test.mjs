import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MAX_NOTES_WORDS, validateNotes, ideationHints } from '../src/ledger.mjs';
import * as workflow from '../src/workflow.mjs';

function makeRepo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-ledger-')));
  const init = spawnSync('git', ['init', '--quiet', root], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  return root;
}

test('validateNotes enforces 800-word budget, truncation and code stripping', () => {
  assert.throws(() => validateNotes('   '), /cannot be empty/);
  const over = Array.from({ length: MAX_NOTES_WORDS + 1 }, (_, i) => `w${i}`).join(' ');
  assert.throws(() => validateNotes(over), /800-word budget/);
  const trunc = validateNotes(over, { truncate: true });
  assert.equal(trunc.truncated, true);
  assert.equal(trunc.words, MAX_NOTES_WORDS);
  const stripped = validateNotes('Approach A\n```js\nconst x = 1;\n```', { stripCode: true });
  assert.match(stripped.text, /\[code omitted -- approach only\]/);
  assert.doesNotMatch(stripped.text, /const x = 1/);
});

test('ideationHints flags code blocks and single approach in ## Approaches', () => {
  const withCode = '# Fix\n\n## Approaches\n- Try A\n```js\nfoo()\n```\n- Try B\n\n## Micro-Spec\n- MS-001: x\n';
  const hints1 = ideationHints(withCode, 'fix');
  assert.equal(hints1.some(h => h.rule === 'code-in-ideation'), true);

  const single = '# Fix\n\n## Approaches\n- Only one\n\n## Micro-Spec\n- MS-001: x\n';
  const hints2 = ideationHints(single, 'fix');
  assert.equal(hints2.some(h => h.rule === 'single-approach'), true);

  const good = '# Fix\n\n## Approaches\n- Approach 1: prose\n- Approach 2: prose\n\n## Micro-Spec\n- MS-001: x\n';
  assert.deepEqual(ideationHints(good, 'fix'), []);
});

test('notes overwrites atomically, preserves approval, lists in context, and resets tunnelVision', () => {
  const root = makeRepo();
  try {
    workflow.init(root, 'generic');
    fs.writeFileSync(path.join(root, 'source.js'), 'export const ok = true;\n');
    fs.writeFileSync(path.join(root, 'fail.js'), 'process.exit(1);\n');
    fs.writeFileSync(path.join(root, 'pass.js'), 'process.exit(0);\n');

    workflow.createChange(root, 'fix-bug', 'fix', 'Fix bug');
    const briefPath = path.join(root, '.agent-workflow/changes/fix-bug/brief.md');
    fs.writeFileSync(briefPath, '# Fix bug\n\n## Micro-Spec\n- MS-001: Bug fixed.\n');
    workflow.approve(root, 'fix-bug', 'Alice');

    const r1 = workflow.check(root, 'fix-bug', [process.execPath, 'fail.js']);
    assert.equal(r1.passed, false);
    const r2 = workflow.check(root, 'fix-bug', [process.execPath, 'fail.js']);
    assert.equal(r2.passed, false);
    assert.match(r2.message, /Tunnel-vision guard/);

    const st1 = workflow.statusJson(root, 'fix-bug');
    assert.equal(st1.tunnelVision.triggered, true);
    assert.equal(st1.tunnelVision.consecutiveFailures, 2);
    assert.equal(st1.approval.current, true);

    workflow.notes(root, 'fix-bug', { text: 'Hypothesis 1 failed. Switching to Hypothesis 2.' });
    workflow.notes(root, 'fix-bug', { text: 'Hypothesis 2 verified.' });
    const readBack = workflow.notes(root, 'fix-bug', { json: true });
    assert.equal(readBack.revision, 2);
    assert.equal(readBack.text.trim(), 'Hypothesis 2 verified.');

    const ctx = JSON.parse(workflow.context(root, 'fix-bug', true));
    assert.deepEqual(ctx.notes, ['.agent-workflow/changes/fix-bug/notes.md']);

    const st2 = workflow.statusJson(root, 'fix-bug');
    assert.equal(st2.tunnelVision.triggered, false);
    assert.equal(st2.tunnelVision.consecutiveFailures, 0);
    assert.equal(st2.approval.current, true);

    const r3 = workflow.check(root, 'fix-bug', [process.execPath, 'pass.js']);
    assert.equal(r3.passed, true);

    workflow.notes(root, 'fix-bug', { clear: true });
    assert.equal(workflow.notes(root, 'fix-bug', { json: true }).exists, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
