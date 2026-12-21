import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audit, contract, gitReader, render } from '../src/architecture.mjs';
import * as w from '../src/workflow.mjs';

const bin = fileURLToPath(new URL('../bin/agent-workflow.mjs', import.meta.url));
function model() {
  return { version: 1, components: [
    { id: 'api', file: 'api.cjs', dependsOn: ['store'] },
    { id: 'store', file: 'store.cjs', dependsOn: [] },
  ], rules: [
    { id: 'uses-store', component: 'api', kind: 'require', literal: './store.cjs' },
    { id: 'no-network', component: 'store', kind: 'forbid', literal: 'fetch(' },
  ], exceptions: [] };
}

test('contract checks references, cycles, paths and exact UTC expiry without executing sources', () => {
  const m = model();
  const check = () => audit(p => p === contract ? JSON.stringify(m) : './store.cjs', '2026-12-21');
  assert.match(render(check()), /n_api --> n_store/);
  m.components[1].dependsOn = ['api'];
  assert.throws(check, /cycle/);
  m.components[1].dependsOn = ['absent'];
  assert.throws(check, /Unknown component/);
  m.components[1].dependsOn = [];
  m.components[1].file = '../secret';
  assert.throws(check, /Unsafe/);
  m.components[1].file = 'store.cjs';
  m.rules[0].literal = 'absent';
  assert.throws(check, /uses-store/);
  m.exceptions.push({ rule: 'uses-store', reason: 'Moving the adapter', expires: '2026-12-22' });
  assert.match(check().warnings[0], /Moving the adapter/);
  for (const date of ['2026-12-21', '2027-02-29', 'yesterday']) {
    m.exceptions[0].expires = date;
    assert.throws(check, /expired/);
  }
  m.rules[0].literal = 'store';
  assert.throws(check, /obsolete/);
});

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-arch-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root });
  const write = (p, value) => fs.writeFileSync(path.join(root, p), value);
  git('init', '-q');
  fs.mkdirSync(path.join(root, 'docs/architecture'), { recursive: true });
  write(contract, JSON.stringify(model()));
  write('api.cjs', `module.exports = require('./store.cjs')`);
  write('store.cjs', 'module.exports = 42');
  write('test.cjs', `require('node:assert/strict').equal(require('./api.cjs'), 42)`);
  return { root, git, write };
}

test('validate reads exactly the selected snapshot, including staged contract deletion', t => {
  const { root, git, write } = project(t);
  const cli = (...args) => spawnSync(process.execPath, [bin, 'validate', ...args], { cwd: root, encoding: 'utf8' });
  git('add', '.');
  write('store.cjs', 'fetch()');
  assert.match(cli().stderr, /no-network/);
  assert.equal(JSON.parse(cli('--staged', '--json').stdout).rules, 2);
  git('add', 'store.cjs');
  write('store.cjs', 'module.exports = 42');
  assert.equal(cli('--staged').status, 1);
  assert.match(cli('--render').stdout, /n_api --> n_store/);
  git('rm', '--cached', '-q', contract);
  assert.match(cli('--staged').stderr, /Missing or excluded index/);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow')), false);
});

test('optional hook rejects a staged violation and allows the corrected commit', t => {
  const { root, git, write } = project(t);
  const hook = path.join(root, '.git/hooks/pre-commit');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.copyFileSync(new URL('../hooks/pre-commit', import.meta.url), hook);
  fs.chmodSync(hook, 0o755);
  const tools = path.join(root, '.git/tools');
  fs.mkdirSync(tools);
  const executable = path.join(tools, 'agent-workflow');
  fs.writeFileSync(executable, '#!/bin/sh\nexec node "$AW_CLI" "$@"\n', { mode: 0o755 });
  const commit = () => spawnSync('git', ['-c', 'core.hooksPath=.git/hooks', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, AW_CLI: bin, PATH: tools + path.delimiter + process.env.PATH },
  });
  write('store.cjs', 'fetch()');
  git('add', '.');
  write('store.cjs', 'module.exports = 42');
  const blocked = commit();
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /no-network/);
  git('add', 'store.cjs');
  const allowed = commit();
  assert.equal(allowed.status, 0, allowed.stderr);
});

test('semantic review remains mandatory with a contract; drift blocks checks and invalidates completion', t => {
  const { root, write } = project(t);
  w.init(root);
  w.createChange(root, 'answer', 'fix', 'Answer');
  write('.agent-workflow/changes/answer/brief.md', '## Micro-Spec\n- MS-001: API returns 42.');
  w.approve(root, 'answer', 'Alice');
  const check = () => w.check(root, 'answer', [process.execPath, 'test.cjs']);
  assert.equal(check().passed, true);
  const options = { results: ['MS-001 verified | api.cjs | test.cjs | Returned 42'] };
  const review = () => w.review(root, 'answer', 'Bob', 'Checked', options);
  assert.throws(review, /architecture-note/);
  options.architectureNote = 'API reads the local store. test.cjs exercised the public entry.';
  review();
  w.finish(root, 'answer');
  assert.equal(w.statusJson(root, 'answer').architectureNote, options.architectureNote);
  write('store.cjs', 'fetch()');
  assert.throws(check, /Architecture drift/);
  assert.equal(w.statusJson(root, 'answer').completion.current, false);
  fs.unlinkSync(path.join(root, contract));
  assert.throws(check, /Missing architecture input/);
});

test('gitReader ignores empty trailing NUL entry in untracked files', t => {
  const { root } = project(t);
  const read = gitReader(root, false, w.safePath);
  assert.throws(() => read(''), /Missing or excluded workspace file/);
});
