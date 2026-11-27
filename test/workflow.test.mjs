import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as workflow from '../src/workflow.mjs';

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
function prepared(t, route = 'fix') {
  const root = repo(t);
  workflow.init(root);
  write(root, 'source.js', 'export const value = 1;\n');
  workflow.withLock(root, () => workflow.createChange(root, slug, route, 'Fix login'));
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
  workflow.review(root, slug, 'Bob', 'Acceptance and diff checked independently.');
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
  for (const [tool, skill] of [['generic', null], ['opencode', '.opencode'], ['claude', '.claude'], ['codex', '.agents']]) {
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
  workflow.review(root, slug, 'Bob', 'Diff and criteria checked.');
  assert.match(workflow.finish(root, slug), /Completed locally.*separate actions/);
  assert.match(workflow.status(root, slug), /completion: current/);
  assert.deepEqual(state(root).events.map(e => e.type), ['created', 'approved', 'check-started', 'check-passed', 'reviewed', 'completed']);
  assert.equal(typeof state(root).completion.fingerprint, 'string');
});

test('infrastructure completion explicitly does not authorize application', t => {
  const root = reviewed(t, 'infra');
  assert.match(fs.readFileSync(path.join(root, `.agent-workflow/changes/${slug}/brief.md`), 'utf8'), /preparation and dry-run only/);
  assert.match(workflow.finish(root, slug), /Applying infrastructure changes is NOT authorized/);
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
  workflow.review(root, slug, 'Bob', 'Config and criteria rechecked.');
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
  assert.match(interrupted, /review: missing\/stale; completion: not current/);
  assert.throws(() => workflow.finish(root, slug), /Passing check missing or stale/);
  assert.throws(() => workflow.review(root, slug, 'Bob', 'Cannot certify running'), /Passing check missing or stale/);
  assert.equal(workflow.withLock(root, () => workflow.check(root, slug, passCommand)).passed, true);
  assert.equal(state(root).check.status, 'passed');
  assert.equal(state(root).review, undefined);
  assert.equal(state(root).completion, undefined);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/lock')), false);
  workflow.review(root, slug, 'Bob', 'Inspected interruption and fresh check.');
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
        assert.match(displayed, /Implement, then run check/);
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

test('fingerprint refuses a Git-indexed submodule directory instead of certifying its contents', t => {
  const root = approved(t);
  write(root, 'vendor/component/source.js', 'nested source');
  // A gitlink index entry suffices; no remote clone or submodule transport needed.
  const indexed = spawnSync('git', ['-C', root, 'update-index', '--add', '--cacheinfo',
    `160000,${'1'.repeat(40)},vendor/component`], { encoding: 'utf8' });
  assert.equal(indexed.status, 0, indexed.stderr);
  const before = state(root);
  assert.throws(() => workflow.fingerprint(root), /Directory\/submodule vendor\/component cannot be fingerprinted/);
  assert.throws(() => workflow.check(root, slug, passCommand), /Run a separate workflow inside that repository/);
  assert.deepEqual(state(root), before);
  assert.equal(fs.existsSync(path.join(root, `.agent-workflow/changes/${slug}/runs`)), false);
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

test('CLI lifecycle preserves command argv literally without a shell or option reparsing', t => {
  const root = repo(t);
  ok(cli(root, 'init'));
  ok(cli(root, 'new', slug, '--route', 'fix', '--title', 'CLI outcome'));
  ok(cli(root, 'approve', slug, '--by', 'Alice'));
  const literal = ['space in argument', '; touch SHOULD-NOT-EXIST', '$(touch ALSO-NOT-CREATED)', '--by', '--', '*.js'];
  const code = `require('node:assert/strict').deepEqual(process.argv.slice(1), ${JSON.stringify(literal)}); console.log('argv preserved')`;
  ok(cli(root, 'check', slug, '--', process.execPath, '-e', code, '--', ...literal));
  assert.deepEqual(state(root).check.command, [process.execPath, '-e', code, '--', ...literal]);
  assert.equal(fs.existsSync(path.join(root, 'SHOULD-NOT-EXIST')), false);
  assert.equal(fs.existsSync(path.join(root, 'ALSO-NOT-CREATED')), false);
  ok(cli(root, 'review', slug, '--by', 'Bob', '--note', 'CLI argv and criteria reviewed'));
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
