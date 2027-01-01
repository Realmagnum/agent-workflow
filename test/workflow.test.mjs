import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as workflow from '../src/workflow.mjs';
import { clarityHints } from '../src/clarity.mjs';

const cliFile = fileURLToPath(new URL('../bin/agent-workflow.mjs', import.meta.url));
const slug = 'fix-login';
const passCommand = [process.execPath, '-e', 'process.exit(0)'];

function repo(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-workflow-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = spawnSync('git', ['init', '--quiet', root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return root;
}
function write(root, file, text) {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}
// Skip only the individual symlink scenario when Windows denies creation.
// Explicit types also cover dangling directory links without relying on inference.
function symlink(t, target, link, type = 'file') {
  try { fs.symlinkSync(target, link, type); }
  catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) {
      t.skip(`Windows symlink creation unavailable (${error.code}); requires Developer Mode or symlink privilege.`);
      return false;
    }
    throw error;
  }
  return true;
}
function state(root) {
  return JSON.parse(fs.readFileSync(path.join(root, '.agent-workflow/changes', slug, 'state.json'), 'utf8'));
}
const verified = { results: ['MS-001 verified | source.js | regression.js | Login succeeded'] };
function fillBrief(root, name = slug) {
  const file = path.join(root, '.agent-workflow/changes', name, 'brief.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('MS-001: ', 'MS-001: Valid credentials allow login.'));
  write(root, 'regression.js', `const assert = require('node:assert/strict');
const login = require('./source.js');
assert.equal(login('valid'), true);
assert.equal(login(''), false);`);
}
function prepared(t, route = 'fix') {
  const root = repo(t);
  workflow.init(root);
  write(root, 'source.js', 'export const value = 1;\n');
  workflow.withLock(root, () => workflow.createChange(root, slug, route, 'Fix login'));
  fillBrief(root);
  return root;
}
function approved(t, route) {
  const root = prepared(t, route);
  workflow.approve(root, slug, 'Alice');
  return root;
}
function checked(t, route) {
  const root = approved(t, route);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  return root;
}
function reviewed(t, route) {
  const root = checked(t, route);
  workflow.review(root, slug, 'Bob', 'Acceptance and diff checked independently.', verified);
  return root;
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

test('init dry-run is read-only and each tool is idempotent', async t => {
  for (const [tool, skill] of [['generic', '.agents'], ['opencode', '.opencode'], ['claude', '.claude'], ['codex', '.agents']]) {
    await t.test(tool, t => {
      const root = repo(t);
      const before = fs.readdirSync(root);
      assert.match(workflow.init(root, tool, true), /Would ensure/);
      assert.deepEqual(fs.readdirSync(root), before);
      workflow.init(root, tool);
      const config = path.join(root, '.agent-workflow/config.json');
      const original = fs.readFileSync(config);
      const mtime = fs.statSync(config).mtimeMs;
      assert.match(workflow.init(root, tool), /Ready/);
      assert.deepEqual(fs.readFileSync(config), original);
      assert.equal(fs.statSync(config).mtimeMs, mtime);
      assert.deepEqual(JSON.parse(original), { version: 1, tool });
      if (skill) assert.equal(fs.readFileSync(path.join(root, skill, 'skills/agent-workflow/SKILL.md'), 'utf8'), workflow.skillText());
    });
  }
});

test('init preflights every conflict before writing any file', t => {
  const root = repo(t);
  const file = write(root, '.opencode/skills/agent-workflow/SKILL.md', 'User-owned skill\n');
  for (const dryRun of [true, false]) {
    assert.throws(() => workflow.init(root, 'opencode', dryRun), /Existing file differs/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'User-owned skill\n');
    assert.equal(fs.existsSync(path.join(root, '.agent-workflow/config.json')), false);
  }
  workflow.init(root);
  assert.throws(() => workflow.init(root, 'claude'), /Existing file differs/);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  assert.throws(() => workflow.init(root, 'unknown'), /Choose --tool/);
});

test('init rejects existing and dangling symlinks in owned files and parents', async t => {
  for (const relative of ['.agent-workflow', '.agent-workflow/config.json', '.opencode', '.opencode/skills/agent-workflow/SKILL.md']) {
    for (const dangling of [false, true]) {
      await t.test(`${relative}, dangling=${dangling}`, t => {
        const root = repo(t);
        const target = path.join(root, 'outside');
        const isDirectory = !relative.includes('.json') && !relative.endsWith('SKILL.md');
        if (!dangling) {
          if (isDirectory) fs.mkdirSync(target);
          else fs.writeFileSync(target, 'User-owned target');
        }
        const link = path.join(root, relative);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        if (!symlink(t, target, link, isDirectory ? 'dir' : 'file')) return;
        for (const dryRun of [true, false]) assert.throws(() => workflow.init(root, 'opencode', dryRun), /Refusing symlink/);
        assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
        if (!dangling) {
          if (isDirectory) assert.deepEqual(fs.readdirSync(target), []);
          else assert.equal(fs.readFileSync(target, 'utf8'), 'User-owned target');
        } else assert.equal(fs.existsSync(target), false);
      });
    }
  }
});

test('clarity hints identify the field, keep literals and count words per sentence', () => {
  const hints = behavior => clarityHints([{ id: 'MS-001', behavior }]).map(h => h.rule);
  assert.deepEqual(hints('При необходимости обновите данные, затем проверьте список.'), ['behavior', 'sequence']);
  assert.deepEqual(hints('Search works as expected.'), ['behavior']);
  assert.deepEqual(hints('The label reads `works as expected`. Set `cache_ttl` to 30 s.'), []);
  assert.deepEqual(hints('Когда запрос пуст, список показывает все 12 строк.'), []);
  assert.deepEqual(hints('word '.repeat(26)), ['long']);
  assert.deepEqual(hints('word '.repeat(25) + 'ends. Short.'), ['long']);
  assert.deepEqual(hints('word '.repeat(24) + 'ends. Short.'), []);
});

test('CLI gives advisory feedback at approval and review without changing the brief or gates', t => {
  const root = prepared(t);
  const brief = '## Micro-Spec\n- MS-001: Вход работает корректно.\n';
  const file = write(root, `.agent-workflow/changes/${slug}/brief.md`, brief);
  const before = state(root);
  assert.match(ok(cli(root, 'status', slug)), /Hint MS-001 \(behavior\)/);
  assert.deepEqual(state(root), before);
  assert.match(ok(cli(root, 'approve', slug, '--by', 'Alice')), /Hint MS-001/);
  assert.equal(fs.readFileSync(file, 'utf8'), brief);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  const vague = ['--result', 'MS-001 verified | source.js | regression.js | OK'];
  assert.match(ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Login tested', ...vague)), /Hint MS-001 \(observation\)/);
  const report = JSON.parse(ok(cli(root, 'status', '--json'))).changes[0];
  assert.deepEqual(report.clarityHints.map(h => h.field), ['behavior', 'observation']);
  assert.equal(report.specError, null);
  assert.match(workflow.finish(root, slug), /Completed locally/);
  workflow.review(root, slug, 'Bob', 'Login tested', verified);
  assert.deepEqual(workflow.statusJson(root, slug).clarityHints.map(h => h.field), ['behavior']);
  fs.writeFileSync(file, brief.replace('Вход работает корректно.', 'После входа открывается профиль.'));
  const changed = workflow.statusJson(root, slug);
  assert.deepEqual(changed.clarityHints, []);
  assert.equal(changed.approval.current, false);
  assert.throws(() => workflow.finish(root, slug), /Approval missing or stale/);
});

test('new changes cannot lose their Micro-Spec contract or approve an empty template', t => {
  const root = repo(t);
  workflow.init(root);
  workflow.createChange(root, slug, 'fix', 'Login');
  assert.throws(() => workflow.approve(root, slug, 'Alice'), /one line per requirement/);
  for (const brief of ['No section', '## Micro-Spec\n', '## Micro-Spec\n- MS-001: OK\n- MS-001: conflict', '## Micro-Spec\n- MS-001: OK\n- MS-2: typo', '## Micro-Spec\n- MS-001: OK\n## Micro-Spec']) {
    write(root, `.agent-workflow/changes/${slug}/brief.md`, brief);
    assert.throws(() => workflow.approve(root, slug, 'Alice'));
    assert.ok(workflow.statusJson(root, slug).specError);
    assert.equal(state(root).approval, undefined);
  }
});

test('each approved behavior needs current implementation, test and observed result', t => {
  const root = prepared(t);
  const brief = `.agent-workflow/changes/${slug}/brief.md`;
  write(root, brief, '## Micro-Spec\r\n- MS-001: Valid credentials allow login.\r\n- MS-002: Empty credentials fail.\r\n');
  write(root, 'source.js', "module.exports = input => input === 'valid';");
  write(root, '.gitignore', 'ignored.js\n');
  write(root, 'ignored.js', '');
  workflow.approve(root, slug, 'Alice');
  const run = () => ok(cli(root, 'check', slug, '--', process.execPath, 'regression.js'));
  run();
  const [first] = verified.results;
  const second = 'MS-002 verified | source.js | regression.js | Empty credentials rejected';
  const review = (...results) => workflow.review(root, slug, 'Bob', 'Checked both login paths', { results });
  assert.throws(() => review(first), /MS-002/);
  assert.throws(() => review(first, first), /Duplicate result/);
  assert.throws(() => review(first, second.replace('002', '003')), /Unknown requirement/);
  for (const file of ['../test.js', 'ignored.js', brief, 'missing.js', '-']) {
    assert.throws(() => review(first, second.replace('regression.js', file)), /workspace fingerprint/);
  }
  assert.equal(state(root).review, undefined);
  for (const outcome of ['partial', 'failed']) {
    assert.match(review(first, `MS-002 ${outcome} | source.js | - | Missing UI test`), /Finish blocked: MS-002/);
    assert.throws(() => workflow.finish(root, slug), /Not verified: MS-002/);
    const progress = workflow.statusJson(root).changes[0];
    assert.equal(progress.requirements[1].outcome, outcome);
    assert.deepEqual(progress.pendingIds, ['MS-002']);
    assert.match(progress.next, /Resolve MS-002/);
    assert.match(workflow.status(root), /MS-002 (partial|failed)/);
  }
  ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'Checked both cases', '--result', second, '--result', first));
  assert.equal(workflow.statusJson(root, slug).next, 'Run finish.');
  workflow.finish(root, slug);
  const report = workflow.statusJson(root, slug);
  assert.equal(report.completion.current, true);
  assert.deepEqual(report.pendingIds, []);
  assert.equal(report.requirements[1].observation, 'Empty credentials rejected');
  assert.equal(state(root).review.recordHash, state(root).check.recordHash);
  run();
  assert.equal(workflow.statusJson(root, slug).requirements[0].outcome, 'pending');
  review(first, second);
  const broken = state(root);
  broken.review.results.pop();
  write(root, `.agent-workflow/changes/${slug}/state.json`, JSON.stringify(broken));
  assert.throws(() => workflow.finish(root, slug), /Missing --result/);
  review(first, second);
  fs.appendFileSync(path.join(root, 'regression.js'), '\n');
  assert.equal(workflow.statusJson(root, slug).requirements[0].outcome, 'stale');
  assert.deepEqual(workflow.statusJson(root, slug).pendingIds, ['MS-001', 'MS-002']);
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
});

test('legacy v1 changes still finish without a Micro-Spec report', t => {
  const root = prepared(t);
  const dir = `.agent-workflow/changes/${slug}`;
  write(root, `${dir}/state.json`, JSON.stringify({ ...state(root), version: 1, depth: undefined }));
  write(root, `${dir}/brief.md`, '## Acceptance\nLogin succeeds');
  workflow.approve(root, slug, 'Alice');
  workflow.check(root, slug, passCommand);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Reviewed', verified), /Legacy change/);
  assert.deepEqual(workflow.statusJson(root, slug).clarityHints, []);
  workflow.review(root, slug, 'Bob', 'Legacy acceptance checked');
  assert.match(workflow.finish(root, slug), /Completed locally/);
});

test('lifecycle enforces approval, passing check and independent review before local completion', t => {
  const root = prepared(t);
  assert.match(workflow.status(root, slug), /Request approval/);
  assert.throws(() => workflow.check(root, slug, passCommand), /Approval missing or stale/);
  assert.throws(() => workflow.approve(root, slug, '  '), /Provide --by/);
  workflow.approve(root, slug, ' Alice ');
  assert.equal(state(root).approval.by, 'Alice');
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Looks good'), /Passing check missing or stale/);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  assert.throws(() => workflow.finish(root, slug), /Independent review missing or stale/);
  assert.throws(() => workflow.review(root, slug, ' aLiCe ', 'Checked'), /independent reviewer/);
  assert.throws(() => workflow.review(root, slug, 'Bob', '  '), /Provide --note/);
  workflow.review(root, slug, 'Bob', 'Diff and criteria checked.', verified);
  assert.match(workflow.finish(root, slug), /Completed locally.*separate actions/);
  assert.match(workflow.status(root, slug), /completion: current/);
  assert.deepEqual(state(root).events.map(e => e.type), ['created', 'approved', 'check-started', 'check-passed', 'reviewed', 'completed']);
  assert.equal(typeof state(root).completion.fingerprint, 'string');
});

test('infrastructure completion explicitly does not authorize application', t => {
  const root = reviewed(t, 'infra');
  assert.match(fs.readFileSync(path.join(root, `.agent-workflow/changes/${slug}/brief.md`), 'utf8'), /preparation and dry-run only/);
  assert.match(workflow.finish(root, slug), /Applying infrastructure changes is NOT authorized/);
  assert.match(workflow.statusJson(root, slug).next, /Applying changes is NOT authorized/);
});

test('source changes stale checks, review and completion; rerun needs fresh review', t => {
  const root = reviewed(t);
  workflow.finish(root, slug);
  write(root, 'source.js', 'export const value = 2;\n');
  assert.match(workflow.status(root, slug), /Approval: current; check: missing\/failed\/stale; review: missing\/stale; completion: not current/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Again'), /Passing check missing or stale/);
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  assert.equal(state(root).review, undefined);
  assert.equal(state(root).completion, undefined);
  assert.throws(() => workflow.finish(root, slug), /Independent review missing or stale/);
});

test('config edits stale checks, review and completion but preserve brief approval', t => {
  const root = reviewed(t);
  workflow.finish(root, slug);
  fs.appendFileSync(path.join(root, '.agent-workflow/config.json'), '\n');
  assert.match(workflow.status(root, slug), /Approval: current; check: missing\/failed\/stale; review: missing\/stale; completion: not current/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Rechecked'), /Passing check missing or stale/);
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  assert.throws(() => workflow.finish(root, slug), /Independent review missing or stale/);
  workflow.review(root, slug, 'Bob', 'Config and criteria rechecked.', verified);
  workflow.finish(root, slug);
  assert.match(workflow.status(root, slug), /completion: current/);
});

test('recorded running check reports interruption and can recover with a fresh run', t => {
  const root = reviewed(t);
  workflow.finish(root, slug);
  const recorded = state(root);
  recorded.check.status = 'running';
  delete recorded.check.exitCode;
  delete recorded.check.at;
  write(root, `.agent-workflow/changes/${slug}/state.json`, JSON.stringify(recorded));
  const interrupted = workflow.status(root, slug);
  assert.match(interrupted, /check: interrupted\/running — inspect before retry/);
  assert.match(workflow.statusJson(root, slug).next, /external effects before retrying/);
  assert.match(interrupted, /review: missing\/stale; completion: not current/);
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Cannot certify running'), /Passing check missing or stale/);
  assert.equal(workflow.withLock(root, () => workflow.check(root, slug, passCommand)).passed, true);
  assert.equal(state(root).check.status, 'passed');
  assert.equal(state(root).review, undefined);
  assert.equal(state(root).completion, undefined);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/lock')), false);
  workflow.review(root, slug, 'Bob', 'Inspected interruption and fresh check.', verified);
  workflow.finish(root, slug);
  assert.match(workflow.status(root, slug), /completion: current/);
});

test('brief edits invalidate approval; renewed approval discards all downstream evidence', t => {
  const root = reviewed(t);
  workflow.finish(root, slug);
  fs.appendFileSync(path.join(root, `.agent-workflow/changes/${slug}/brief.md`), '\nNew acceptance criterion\n');
  assert.match(workflow.status(root, slug), /Approval: missing\/stale/);
  for (const fn of [() => workflow.check(root, slug, passCommand), () => workflow.review(root, slug, 'Bob', 'Again'), () => workflow.finish(root, slug)]) assert.throws(fn, /Approval missing or stale/);
  workflow.approve(root, slug, 'Alice');
  for (const field of ['check', 'review', 'completion']) assert.equal(state(root)[field], undefined);
});

test('failed checks retain logs and revoke previous review/completion', t => {
  const root = reviewed(t);
  workflow.finish(root, slug);
  const result = workflow.check(root, slug, [process.execPath, '-e', 'console.log("test output"); console.error("failure detail"); process.exit(7)']);
  assert.equal(result.passed, false);
  const current = state(root);
  assert.equal(current.check.status, 'failed');
  assert.equal(current.check.exitCode, 7);
  assert.match(workflow.statusJson(root, slug).next, /Inspect the failed check/);
  assert.equal(current.review, undefined);
  assert.equal(current.completion, undefined);
  assert.equal(fs.readFileSync(path.join(root, current.check.run, 'stdout.log'), 'utf8'), 'test output\n');
  assert.equal(fs.readFileSync(path.join(root, current.check.run, 'stderr.log'), 'utf8'), 'failure detail\n');
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
});

test('repeated checks retain immutable per-run start, result and log evidence', t => {
  const root = approved(t);
  const before = workflow.fingerprint(root);
  const firstCommand = [process.execPath, '-e', 'console.log("first run"); console.error("first diagnostic"); process.exit(4)'];
  assert.equal(workflow.check(root, slug, firstCommand).passed, false);
  const first = state(root).check;
  const files = ['start.json', 'result.json', 'stdout.log', 'stderr.log'];
  const original = Object.fromEntries(files.map(file => [file, fs.readFileSync(path.join(root, first.run, file))]));
  const start = JSON.parse(original['start.json']);
  const result = JSON.parse(original['result.json']);
  const sha256 = value => createHash('sha256').update(value).digest('hex');
  assert.equal(start.status, 'running');
  assert.equal(start.beforeFingerprint, before);
  assert.deepEqual(start.command, firstCommand);
  assert.equal(start.run, first.run);
  assert.equal(start.startedAt, first.startedAt);
  assert.ok(Number.isFinite(Date.parse(start.startedAt)));
  assert.equal(start.afterFingerprint, undefined);
  assert.equal(start.exitCode, undefined);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.command, firstCommand);
  assert.equal(result.beforeFingerprint, before);
  assert.equal(result.afterFingerprint, before);
  assert.equal(result.exitCode, 4);
  assert.equal(result.signal, null);
  assert.equal(result.error, null);
  assert.equal(result.stdoutHash, sha256(original['stdout.log']));
  assert.equal(result.stderrHash, sha256(original['stderr.log']));
  assert.equal(first.recordHash, sha256(original['result.json']));
  const { recordHash, ...recordedFields } = first;
  assert.deepEqual(result, recordedFields);

  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  const second = state(root).check;
  assert.notEqual(second.run, first.run);
  assert.deepEqual(second.command, passCommand);
  assert.equal(second.exitCode, 0);
  assert.equal(second.recordHash, sha256(fs.readFileSync(path.join(root, second.run, 'result.json'))));
  for (const file of files) assert.deepEqual(fs.readFileSync(path.join(root, first.run, file)), original[file]);
  assert.deepEqual(state(root).events.filter(event => event.type.startsWith('check-')).map(event => [event.type, event.run]), [
    ['check-started', first.run], ['check-failed', first.run],
    ['check-started', second.run], ['check-passed', second.run],
  ]);
  assert.equal(workflow.fingerprint(root), before);
  assert.match(workflow.status(root, slug), /check: passed\/current/);
});

test('missing or modified run evidence invalidates review, finish and displayed completion', async t => {
  for (const file of ['stdout.log', 'stderr.log', 'result.json']) {
    for (const action of ['remove', 'modify']) {
      await t.test(`${action} ${file}`, t => {
        const root = reviewed(t);
        workflow.finish(root, slug);
        const recorded = state(root);
        const before = workflow.fingerprint(root);
        const evidence = path.join(root, recorded.check.run, file);
        const original = fs.readFileSync(evidence);
        if (action === 'remove') fs.unlinkSync(evidence);
        else if (file === 'result.json') {
          // Keep valid JSON: verification must detect changed bytes, not just parse errors.
          const result = JSON.parse(original);
          result.command = [process.execPath, '-e', 'console.log("not the original check")'];
          fs.writeFileSync(evidence, JSON.stringify(result, null, 2) + '\n');
        } else fs.appendFileSync(evidence, 'tampered log\n');
        assert.equal(workflow.fingerprint(root), before, 'evidence must be checked independently of source fingerprint');
        assert.throws(() => workflow.review(root, slug, 'Bob', 'Cannot trust damaged evidence'), /Passing check missing or stale/);
        assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
        const displayed = workflow.status(root, slug);
        assert.match(displayed, /Approval: current; check: missing\/failed\/stale; review: missing\/stale; completion: not current/);
        assert.match(displayed, /Inspect stale or missing evidence. Repeat check/);
        assert.deepEqual(state(root), recorded, 'failed gates and status must not rewrite historical state');
        fs.writeFileSync(evidence, original);
        assert.match(workflow.status(root, slug), /check: passed\/current; review: current; completion: current/);
      });
    }
  }
});

test('missing executable fails with diagnostic rather than recording success', t => {
  const root = approved(t);
  assert.equal(workflow.check(root, slug, [path.join(root, 'no-such-command')]).passed, false);
  const current = state(root).check;
  assert.equal(current.status, 'failed');
  assert.equal(current.exitCode, null);
  assert.match(current.error, /ENOENT/);
  const result = JSON.parse(fs.readFileSync(path.join(root, current.run, 'result.json'), 'utf8'));
  assert.equal(result.error, current.error);
  assert.equal(result.exitCode, null);
  assert.deepEqual(result.command, [path.join(root, 'no-such-command')]);
  assert.match(fs.readFileSync(path.join(root, current.run, 'stderr.log'), 'utf8'), /ENOENT/);
});

test('check detects source and brief mutation even when command exits zero', async t => {
  for (const file of ['source.js', `.agent-workflow/changes/${slug}/brief.md`]) {
    await t.test(file, t => {
      const root = approved(t);
      const before = workflow.fingerprint(root);
      const code = `require('node:fs').appendFileSync(${JSON.stringify(file)}, '\\nchanged\\n')`;
      assert.equal(workflow.check(root, slug, [process.execPath, '-e', code]).passed, false);
      const current = state(root).check;
      assert.equal(current.exitCode, 0);
      assert.equal(current.sourceUnchanged, file !== 'source.js');
      assert.equal(current.briefUnchanged, file === 'source.js');
      const start = JSON.parse(fs.readFileSync(path.join(root, current.run, 'start.json'), 'utf8'));
      const result = JSON.parse(fs.readFileSync(path.join(root, current.run, 'result.json'), 'utf8'));
      assert.equal(start.beforeFingerprint, before);
      assert.equal(current.beforeFingerprint, before);
      assert.equal(result.beforeFingerprint, before);
      assert.equal(result.afterFingerprint, workflow.fingerprint(root));
      assert.equal(current.afterFingerprint, result.afterFingerprint);
      assert.equal(result.status, 'failed');
      assert.equal(result.exitCode, 0);
      assert.equal(result.sourceUnchanged, file !== 'source.js');
      assert.equal(result.briefUnchanged, file === 'source.js');
      assert.deepEqual(result.command, [process.execPath, '-e', code]);
      if (file === 'source.js') assert.notEqual(result.beforeFingerprint, result.afterFingerprint);
      else assert.equal(result.beforeFingerprint, result.afterFingerprint);
      assert.throws(() => workflow.finish(root, slug), /missing or stale/);
    });
  }
});

test('optional Allowed Files scope guard blocks edits outside the approved list', t => {
  const root = repo(t);
  workflow.init(root);
  write(root, 'source.js', 'module.exports = 1;\n');
  write(root, 'regression.js', "require('node:assert/strict').equal(require('./source.js'), 1);\n");
  workflow.withLock(root, () => workflow.createChange(root, slug, 'fix', 'Scoped change'));
  const brief = `.agent-workflow/changes/${slug}/brief.md`;
  const scoped = '# Scoped change\n\n## Allowed Files\n- source.js\n- regression.js\n\n## Micro-Spec\n- MS-001: Source exports 1.\n';
  write(root, brief, scoped);
  assert.match(workflow.approve(root, slug, 'Alice'), /Scope guard: 2 pattern/);
  write(root, 'source.js', 'module.exports = 1; // reviewed edit\n');
  write(root, 'regression.js', "require('node:assert/strict').equal(require('./source.js'), 1);\nconsole.log('checked');\n");
  write(root, 'notes.txt', 'extra');
  assert.throws(() => workflow.check(root, slug, [process.execPath, 'regression.js']), /Outside approved scope: notes\.txt/);
  const blocked = workflow.statusJson(root, slug);
  assert.match(blocked.scopeError, /notes\.txt/);
  assert.match(blocked.next, /Outside approved scope/);
  assert.deepEqual(blocked.scopePatterns, ['source.js', 'regression.js']);
  assert.equal(state(root).check, undefined);
  fs.unlinkSync(path.join(root, 'notes.txt'));
  assert.equal(workflow.check(root, slug, [process.execPath, 'regression.js']).passed, true);
  write(root, 'notes.txt', 'extra');
  write(root, brief, scoped.replace('- regression.js', '- regression.js\n- notes.txt'));
  assert.equal(workflow.statusJson(root, slug).approval.current, false);
  workflow.approve(root, slug, 'Alice');
  assert.equal(workflow.check(root, slug, [process.execPath, 'regression.js']).passed, true);
  fs.unlinkSync(path.join(root, 'notes.txt'));
  write(root, brief, scoped.replace(/- source\.js\n- regression\.js/, '- *.js\n- docs/**'));
  assert.match(workflow.approve(root, slug, 'Alice'), /Scope guard/);
  write(root, 'nested.txt', 'outside');
  assert.throws(() => workflow.check(root, slug, [process.execPath, 'regression.js']), /nested\.txt/);
  fs.unlinkSync(path.join(root, 'nested.txt'));
  assert.equal(workflow.check(root, slug, [process.execPath, 'regression.js']).passed, true);
  write(root, brief, scoped.replace('- source.js', '- ../escape'));
  assert.throws(() => workflow.approve(root, slug, 'Alice'), /Invalid ## Allowed Files/);
  assert.equal(workflow.statusJson(root, slug).approval.current, false);
  assert.deepEqual(state(root).approval.scope, ['*.js', 'docs/**']);
});

test('fingerprint includes tracked/untracked source and deletion', t => {
  const root = repo(t);
  const file = write(root, 'tracked.js', 'one');
  const added = spawnSync('git', ['-C', root, 'add', 'tracked.js'], { encoding: 'utf8' });
  assert.equal(added.status, 0, added.stderr);
  const original = workflow.fingerprint(root);
  write(root, 'tracked.js', 'two');
  assert.notEqual(workflow.fingerprint(root), original);
  write(root, 'tracked.js', 'one');
  assert.equal(workflow.fingerprint(root), original);
  fs.unlinkSync(file);
  assert.notEqual(workflow.fingerprint(root), original);
  write(root, 'tracked.js', 'one');
  write(root, 'new file.js', 'untracked');
  assert.notEqual(workflow.fingerprint(root), original);
  fs.unlinkSync(path.join(root, 'new file.js'));
  assert.equal(workflow.fingerprint(root), original);
});

test('fingerprint keeps the 0.6.0 framing for deleted tracked files', t => {
  const root = repo(t);
  write(root, 'tracked.js', 'one');
  assert.equal(spawnSync('git', ['-C', root, 'add', 'tracked.js']).status, 0);
  fs.unlinkSync(path.join(root, 'tracked.js'));
  const expected = createHash('sha256').update(JSON.stringify('tracked.js') + 'deleted').digest('hex');
  assert.equal(workflow.fingerprint(root), expected);
});

test('fingerprint includes POSIX executable bits', {
  skip: process.platform === 'win32' ? 'Windows chmod does not implement POSIX executable permission bits.' : false,
}, t => {
  const root = repo(t);
  const file = write(root, 'executable.js', 'one');
  fs.chmodSync(file, 0o644);
  const original = workflow.fingerprint(root);
  fs.chmodSync(file, 0o755);
  assert.notEqual(workflow.fingerprint(root), original);
  fs.chmodSync(file, 0o644);
  assert.equal(workflow.fingerprint(root), original);
});

test('fingerprint includes dangling symlink targets', t => {
  const root = repo(t);
  const link = path.join(root, 'link');
  if (!symlink(t, 'missing-one', link)) return;
  const linked = workflow.fingerprint(root);
  fs.unlinkSync(link);
  if (!symlink(t, 'missing-two', link)) return;
  assert.notEqual(workflow.fingerprint(root), linked);
});

test('fingerprint includes a submodule gitlink commit rather than reading nested files', t => {
  const root = approved(t);
  write(root, 'vendor/component/source.js', 'nested source');
  const add = oid => spawnSync('git', ['-C', root, 'update-index', '--add', '--cacheinfo',
    `160000,${oid},vendor/component`], { encoding: 'utf8' });
  const first = add('1'.repeat(40));
  assert.equal(first.status, 0, first.stderr);
  const before = workflow.fingerprint(root);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  write(root, 'vendor/component/source.js', 'changed nested source is a separate repository');
  assert.equal(workflow.fingerprint(root), before);
  const second = add('2'.repeat(40));
  assert.equal(second.status, 0, second.stderr);
  assert.notEqual(workflow.fingerprint(root), before);
});

test('fingerprint ignores ignored files and change metadata, not workflow config', t => {
  const root = prepared(t);
  write(root, '.gitignore', 'ignored/\n');
  const original = workflow.fingerprint(root);
  write(root, 'ignored/cache', 'cache');
  write(root, '.agent-workflow/changes/other/brief.md', 'metadata');
  write(root, '.agent-workflow/lock', 'lock metadata');
  assert.equal(workflow.fingerprint(root), original);
  fs.appendFileSync(path.join(root, '.agent-workflow/config.json'), '\n');
  assert.notEqual(workflow.fingerprint(root), original);
});

test('change paths reject traversal, invalid slugs, routes, titles and duplicate creation', t => {
  const root = prepared(t);
  const original = state(root);
  for (const invalid of ['', '../escape', '/absolute', 'UPPER', 'a/b', 'a\\b', 'a--b', '-a', 'a-', 'a'.repeat(65)]) {
    assert.throws(() => workflow.createChange(root, invalid, 'fix', 'Title'), /lowercase name/);
    assert.throws(() => workflow.status(root, invalid || '../escape'), /lowercase name/);
  }
  assert.throws(() => workflow.createChange(root, 'valid', 'bad', 'Title'), /Choose --route/);
  assert.throws(() => workflow.createChange(root, 'valid', 'fix', '  '), /Provide --title/);
  assert.throws(() => workflow.createChange(root, slug, 'fix', 'Replacement'), /already exists/);
  assert.deepEqual(state(root), original);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/changes/valid')), false);
  workflow.createChange(root, 'a'.repeat(64), 'feature', 'Boundary name');
});

test('load refuses symlinked brief, state and change directory, including dangling links', async t => {
  for (const name of ['brief.md', 'state.json', 'directory']) {
    for (const dangling of [false, true]) {
      await t.test(`${name}, dangling=${dangling}`, t => {
        const root = prepared(t);
        const dir = path.join(root, '.agent-workflow/changes', slug);
        const owned = name === 'directory' ? dir : path.join(dir, name);
        const target = path.join(root, 'outside');
        if (!dangling) fs.renameSync(owned, target);
        else fs.rmSync(owned, { recursive: true });
        if (!symlink(t, target, owned, name === 'directory' ? 'dir' : 'file')) return;
        assert.throws(() => workflow.approve(root, slug, 'Alice'), /Refusing symlink/);
        assert.equal(fs.lstatSync(owned).isSymbolicLink(), true);
      });
    }
  }
});

test('lock requires init, excludes concurrent writers and cleans up after errors', t => {
  const root = repo(t);
  assert.throws(() => workflow.withLock(root, () => {}), /Run init first/);
  workflow.init(root);
  const lock = path.join(root, '.agent-workflow/lock');
  assert.equal(workflow.withLock(root, () => {
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, process.pid);
    assert.throws(() => workflow.withLock(root, () => assert.fail('nested writer entered')), /Another operation holds/);
    return 42;
  }), 42);
  assert.equal(fs.existsSync(lock), false);
  assert.throws(() => workflow.withLock(root, () => { throw new Error('operation failed'); }), /operation failed/);
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, 'existing lock');
  assert.throws(() => workflow.withLock(root, () => {}), /confirm no command is running/);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'existing lock');
});

test('lock refuses dangling symlinks without creating their target', t => {
  const root = repo(t);
  workflow.init(root);
  const target = path.join(root, 'missing-lock-target');
  if (!symlink(t, target, path.join(root, '.agent-workflow/lock'))) return;
  assert.throws(() => workflow.withLock(root, () => assert.fail('entered')), /Refusing symlink/);
  assert.equal(fs.existsSync(target), false);
});

test('context indexes nested AGENTS instructions without requiring root docs', t => {
  const root = repo(t);
  write(root, 'services/api/AGENTS.md', 'Service instructions');
  write(root, 'docs/README.md', 'Documentation index');
  const map = JSON.parse(workflow.context(root, undefined, true));
  assert.deepEqual(map.start, ['docs/README.md', 'services/api/AGENTS.md']);
});

test('CLI lifecycle preserves command argv literally without a shell or option reparsing', t => {
  const root = repo(t);
  ok(cli(root, 'init'));
  ok(cli(root, 'new', slug, '--route', 'fix', '--title', 'CLI outcome'));
  fillBrief(root, slug);
  write(root, 'source.js', '');
  ok(cli(root, 'approve', slug, '--by', 'Alice'));
  const literal = ['space in argument', '; touch SHOULD-NOT-EXIST', '$(touch ALSO-NOT-CREATED)', '--by', '--', '*.js'];
  const code = `require('node:assert/strict').deepEqual(process.argv.slice(1), ${JSON.stringify(literal)}); console.log('argv preserved')`;
  ok(cli(root, 'check', slug, '--', process.execPath, '-e', code, '--', ...literal));
  assert.deepEqual(state(root).check.command, [process.execPath, '-e', code, '--', ...literal]);
  assert.equal(fs.existsSync(path.join(root, 'SHOULD-NOT-EXIST')), false);
  assert.equal(fs.existsSync(path.join(root, 'ALSO-NOT-CREATED')), false);
  ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'CLI argv and criteria reviewed', '--result', verified.results[0]));
  assert.match(ok(cli(root, 'finish', slug)), /Completed locally/);
  assert.match(ok(cli(root, 'status')), /completion: current/);
});

test('CLI parsing rejects unknown/duplicate/missing options, extra positionals and absent check separator', t => {
  const root = approved(t);
  const cases = [
    [['wat'], /Unknown command/],
    [['init', '--wat'], /Unknown option/],
    [['init', '--tool', 'generic', '--tool', 'claude'], /Duplicate option/],
    [['init', '--tool'], /Missing value/],
    [['new', slug, '--route', '--title', 'Outcome'], /Missing value/],
    [['finish', slug, 'extra'], /Unexpected or missing arguments/],
    [['approve', '--by', 'Alice'], /Unexpected or missing arguments/],
    [['check', slug, process.execPath, '-e', 'process.exit(0)'], /after --/],
    [['check', slug, '--'], /explicit command/],
    [['check', slug, '--by', 'Alice', '--', ...passCommand], /Unknown option/],
  ];
  for (const [args, pattern] of cases) rejected(cli(root, ...args), pattern);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/lock')), false);
  assert.match(ok(cli(root, '--help')), /NOT sandboxed/);
});

test('CLI parsing accepts dashed option values and --option=value forms', t => {
  const root = repo(t);
  ok(cli(root, 'init'));
  rejected(cli(root, 'init', '--dry-run=true'), /does not take a value/);
  rejected(cli(root, 'init', '--tool='), /Missing value/);
  rejected(cli(root, 'init', '--tool', 'generic', '--tool=claude'), /Duplicate option/);
  rejected(cli(root, 'new', 'bad-slug', '--route', '--title=Outcome'), /Missing value/);
  ok(cli(root, 'new', 'dashed-title', '--route', 'fix', '--title', '--dry-run flag bug'));
  assert.equal(workflow.statusJson(root, 'dashed-title').title, '--dry-run flag bug');
  ok(cli(root, 'new', 'inline-title', '--route=fix', '--title=--route'));
  assert.equal(workflow.statusJson(root, 'inline-title').title, '--route');
  fillBrief(root, 'dashed-title');
  write(root, 'source.js', '');
  ok(cli(root, 'approve', 'dashed-title', '--by', 'Alice'));
  ok(cli(root, 'check', 'dashed-title', '--', ...passCommand));
  ok(cli(root, 'review', 'dashed-title', '--by', 'Bob', '--note', '--strict flag breaks parser', '--result=' + verified.results[0]));
  assert.equal(workflow.statusJson(root, 'dashed-title').review.note, '--strict flag breaks parser');
  ok(cli(root, 'review', 'dashed-title', '--by', 'Bob', '--note=--by', '--result', verified.results[0]));
  assert.equal(workflow.statusJson(root, 'dashed-title').review.note, '--by');
});

test('init --update preserves default file mode on POSIX while state.json stays 0600', {
  skip: process.platform === 'win32' ? 'Windows does not preserve POSIX file mode bits.' : false,
}, t => {
  const root = repo(t);
  workflow.init(root, 'opencode');
  const config = path.join(root, '.agent-workflow/config.json');
  const initialMode = fs.statSync(config).mode & 0o777;
  workflow.init(root, 'claude', false, { update: true });
  assert.equal(fs.statSync(config).mode & 0o777, initialMode);
  workflow.createChange(root, slug, 'fix', 'Outcome');
  assert.equal(fs.statSync(path.join(root, '.agent-workflow/changes', slug, 'state.json')).mode & 0o777, 0o600);
});

test('CLI failed check exits one, writes evidence and releases lock', t => {
  const root = approved(t);
  const result = cli(root, 'check', slug, '--', process.execPath, '-e', 'process.exit(3)');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Check failed/);
  assert.equal(state(root).check.exitCode, 3);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/lock')), false);
});

test('repository canonicalizes Windows drive-letter casing', {
  skip: process.platform !== 'win32' ? 'Windows drive-letter casing regression; requires a Windows filesystem.' : false,
}, t => {
  const root = repo(t);
  if (!/^[a-z]:[\\\\/]/i.test(root)) {
    t.skip('Temporary repository uses a UNC path rather than a drive letter.');
    return;
  }
  const drive = root[0];
  const alternateDrive = drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase();
  const alternateRoot = alternateDrive + root.slice(1);
  assert.notEqual(alternateRoot, root);
  const resolved = workflow.repository(alternateRoot);
  assert.equal(resolved.toLowerCase(), fs.realpathSync(root).toLowerCase());
  assert.equal(fs.statSync(resolved, { bigint: true }).ino, fs.statSync(root, { bigint: true }).ino);
});

test('repository requires Git root and doctor states trust limitations', t => {
  const root = repo(t);
  assert.equal(workflow.repository(root), root);
  const child = path.join(root, 'nested');
  fs.mkdirSync(child);
  assert.throws(() => workflow.repository(child), /repository root/);
  rejected(cli(child, 'init'), /repository root/);
  assert.match(workflow.doctor(root), /No sandbox, identity authentication, automatic delegation, publication or deployment/);
  assert.match(workflow.doctor(root), /run init/);
  workflow.init(root);
  assert.match(workflow.doctor(root), /initialized/);
});

// Names are self-reported attestations, not authenticated reviewer identities.
// Ignored files and metadata are deliberately outside source checks. These tests
// do not claim sandboxing, real review quality, or exercise the 120-second timeout.

test('init ignores runtime files and --update refreshes generated files without deleting old skills', t => {
  const root = repo(t);
  workflow.init(root, 'opencode');
  assert.equal(fs.readFileSync(path.join(root, '.agent-workflow/.gitignore'), 'utf8'), '/changes/\n/lock\n');
  assert.throws(() => workflow.init(root, 'claude'), /Existing file differs.*--update/);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  workflow.init(root, 'claude', false, { update: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.agent-workflow/config.json'), 'utf8')).tool, 'claude');
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/agent-workflow/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.opencode/skills/agent-workflow/SKILL.md')), 'old skill is retained');
  const skill = path.join(root, '.claude/skills/agent-workflow/SKILL.md');
  fs.appendFileSync(skill, '\nmanual edit');
  assert.throws(() => workflow.init(root, 'claude'), /Existing file differs/);
  assert.throws(() => workflow.init(root, 'claude', false, { update: true }), /merge manually/);
  assert.equal(fs.readFileSync(skill, 'utf8'), workflow.skillText() + '\nmanual edit');
});

test('update preflights custom ignore and config before switching tools', t => {
  const root = repo(t);
  workflow.init(root);
  const config = path.join(root, '.agent-workflow/config.json');
  const original = fs.readFileSync(config, 'utf8');
  write(root, '.agent-workflow/.gitignore', '/private/\n');
  for (const dry of [true, false]) assert.throws(() => workflow.init(root, 'claude', dry, { update: true }), /gitignore.*merge manually/);
  assert.equal(fs.readFileSync(config, 'utf8'), original);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  fs.writeFileSync(config, '{"custom":true}');
  assert.throws(() => workflow.init(root, 'claude', false, { update: true }), /config.json.*merge manually/);
  assert.equal(fs.readFileSync(config, 'utf8'), '{"custom":true}');
});

test('binary file contents cannot mimic a second file in a fingerprint', t => {
  const root = repo(t);
  write(root, 'za', 'first');
  write(root, 'zb', 'second');
  const fp = workflow.fingerprint(root);
  const mode = fs.statSync(path.join(root, 'zb')).mode & 0o111;
  fs.unlinkSync(path.join(root, 'zb'));
  write(root, 'za', `first\0"zb"file:${mode}:second`);
  assert.notEqual(workflow.fingerprint(root), fp);
});

test('explicit self-review is recorded as self-attested and not called independent', t => {
  const root = approved(t);
  assert.equal(workflow.check(root, slug, passCommand).passed, true);
  assert.throws(() => workflow.review(root, slug, 'Alice', 'Checked by myself'), /independent reviewer/);
  assert.match(workflow.review(root, slug, 'Alice', 'Checked by myself', { self: true, ...verified }), /Self-review/);
  assert.match(workflow.finish(root, slug), /self-reviewed; independence not verified/);
  assert.match(workflow.status(root, slug), /review: current \(self-attested\)/);
});

test('abandon preserves history and blocks later transitions', t => {
  const root = prepared(t);
  assert.throws(() => workflow.abandon(root, slug, '  '), /Provide --reason/);
  workflow.abandon(root, slug, 'Replaced by another task');
  assert.match(workflow.status(root, slug), /Abandoned: Replaced by another task/);
  assert.throws(() => workflow.approve(root, slug, 'Alice'), /abandoned/);
  assert.throws(() => workflow.check(root, slug, passCommand), /abandoned/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'x'), /abandoned/);
  assert.throws(() => workflow.finish(root, slug), /abandoned/);
  assert.throws(() => workflow.abandon(root, slug, 'again'), /already abandoned/);
});

test('status tolerates stray files and damaged changes and gives friendly errors', t => {
  const root = repo(t);
  assert.match(workflow.status(root), /Not initialized/);
  workflow.init(root);
  workflow.createChange(root, 'alpha', 'fix', 'Alpha');
  workflow.createChange(root, 'beta', 'fix', 'Beta');
  write(root, '.agent-workflow/changes/.DS_Store', 'junk');
  assert.match(workflow.status(root), /alpha \(fix\): Alpha/);
  fs.writeFileSync(path.join(root, '.agent-workflow/changes/beta/state.json'), '{oops');
  const out = workflow.status(root);
  assert.match(out, /alpha \(fix\): Alpha/);
  assert.match(out, /beta: invalid state/);
  const data = workflow.statusJson(root);
  assert.equal(data.changes.length, 2);
  assert.match(data.changes.find(item => item.slug === 'beta').error, /unreadable state/);
  assert.throws(() => workflow.status(root, 'missing'), /was not found/);
  assert.throws(() => workflow.status(root, '../escape'), /lowercase name/);
});

test('check rejects a command that removes the lock and reports it as failed', t => {
  const root = approved(t);
  const result = workflow.withLock(root, () => workflow.check(root, slug, [process.execPath, '-e', "require('fs').unlinkSync('.agent-workflow/lock')"]));
  assert.equal(result.passed, false);
  assert.match(result.message, /lock was removed or replaced/);
  const check = state(root).check;
  assert.equal(check.status, 'running');
  const record = JSON.parse(fs.readFileSync(path.join(root, check.run, 'result.json'), 'utf8'));
  assert.equal(record.status, 'failed');
  assert.equal(record.lockIntact, false);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/lock')), false);
});

test('same PID with a different token cannot finalize a check or delete the replacement lock', t => {
  const root = approved(t);
  const result = workflow.check(root, slug, [process.execPath, '-e', `
    const fs = require('fs'), file = '.agent-workflow/lock';
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({...lock, token: 'replacement'}));
  `]);
  assert.equal(result.passed, false);
  assert.equal(state(root).check.status, 'running');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.agent-workflow/lock'), 'utf8')).token, 'replacement');
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Reviewed'), /Passing check missing/);
});

test('check reports missing runtime files clearly instead of masking the error', t => {
  const root = approved(t);
  assert.throws(() => workflow.withLock(root, () => workflow.check(root, slug, ['git', 'clean', '-fdx'])),
    /Workflow runtime files disappeared|Workflow state disappeared/);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow')), false);
});

test('check preserves raw output bytes and records execution environment', t => {
  const root = approved(t);
  const result = workflow.check(root, slug, [process.execPath, '-e', 'process.stdout.write(Buffer.from([255,254,65]))']);
  assert.equal(result.passed, true);
  const check = state(root).check;
  const log = fs.readFileSync(path.join(root, check.run, 'stdout.log'));
  assert.deepEqual([...log], [255, 254, 65]);
  assert.equal(check.stdoutHash, createHash('sha256').update(log).digest('hex'));
  assert.match(check.environment.node, /^v/);
  assert.equal(check.environment.platform, process.platform);
  assert.ok(check.environment.git);
  assert.equal(check.timeoutSeconds, 120);
});

test('check timeout is configurable and fails a never-ending command', t => {
  const root = approved(t);
  const result = workflow.check(root, slug, [process.execPath, '-e', 'setInterval(() => {}, 1000)'], { timeout: 1 });
  assert.equal(result.passed, false);
  assert.match(state(root).check.error, /ETIMEDOUT|timed out/i);
  assert.equal(state(root).check.status, 'failed');
  assert.throws(() => workflow.check(root, slug, passCommand, { timeout: 0 }), /Timeout must be/);
});

test('titles reject newlines and control characters', t => {
  const root = prepared(t);
  assert.throws(() => workflow.createChange(root, 'multi', 'fix', 'one\ntwo'), /single line/);
  assert.throws(() => workflow.createChange(root, 'ctrl', 'fix', 'one\ttwo'), /single line/);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/changes/multi')), false);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/changes/ctrl')), false);
});

test('CLI derives a slug from a Russian title, supports --self, --json and abandon', t => {
  const root = repo(t);
  ok(cli(root, 'init', '--tool', 'generic'));
  const created = ok(cli(root, 'new', '--route', 'fix', '--title', 'Исправить вход'));
  assert.match(created, /Created ispravit-vkhod/);
  fillBrief(root, 'ispravit-vkhod');
  write(root, 'source.js', '');
  ok(cli(root, 'approve', 'ispravit-vkhod', '--by', 'Alice'));
  ok(cli(root, 'check', 'ispravit-vkhod', '--timeout', '5', '--', ...passCommand));
  ok(cli(root, 'review', 'ispravit-vkhod', '--by', 'Alice', '--note', 'Self check', '--self', '--result', verified.results[0]));
  assert.match(ok(cli(root, 'finish', 'ispravit-vkhod')), /self-reviewed; independence not verified/);
  const data = JSON.parse(ok(cli(root, 'status', '--json')));
  assert.equal(data.changes[0].review.self, true);
  ok(cli(root, 'abandon', 'ispravit-vkhod', '--reason', 'Superseded'));
  assert.match(ok(cli(root, 'status', 'ispravit-vkhod')), /Abandoned: Superseded/);
});

test('doctor reports ignore coverage and warns when runtime files are not ignored', t => {
  const root = repo(t);
  workflow.init(root);
  assert.match(workflow.doctor(root), /Runtime ignore: ok/);
  fs.writeFileSync(path.join(root, '.agent-workflow/.gitignore'), '');
  assert.match(workflow.doctor(root), /Runtime changes\/lock are NOT ignored/);
  assert.match(workflow.doctor(root), /Runtime ignore: WARNING/);
});

test('doctor warns when config.json is ignored and does not certify its changes', t => {
  const root = repo(t);
  workflow.init(root);
  write(root, '.gitignore', '.agent-workflow/config.json\n');
  const out = workflow.doctor(root);
  assert.match(out, /Config visible: NO/);
  assert.match(out, /config\.json is ignored; changes to it will not be fingerprinted/);
});
