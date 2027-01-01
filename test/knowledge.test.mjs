import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as w from '../src/workflow.mjs';
import { defaultDepth } from '../src/knowledge.mjs';

const bin = fileURLToPath(new URL('../bin/agent-workflow.mjs', import.meta.url));
const results = ['MS-001 verified | login.cjs | test.cjs | Empty input rejected'];
const command = [process.execPath, 'test.cjs'];
function fixture(t, route = 'product', depth) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-docs-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cli = (...args) => execFileSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8' });
  const write = (p, s) => fs.writeFileSync(path.join(root, p), s);
  const read = p => fs.readFileSync(path.join(root, p), 'utf8');
  execFileSync('git', ['init', '-q', root]);
  write('README.md', 'Project index');
  write('login.cjs', 'module.exports = input => input.length > 0;');
  write('test.cjs', `require('node:assert/strict').equal(require('./login.cjs')(''), false)`);
  w.init(root);
  cli('new', 'login', '--route', route, '--title', 'Reject empty input', ...(depth ? ['--depth', depth] : []));
  write('.agent-workflow/changes/login/brief.md', 'Private notes\n## Micro-Spec\n- MS-001: Empty input fails.\n');
  const status = () => w.statusJson(root, 'login');
  const paths = status().documents;
  const fill = () => {
    for (const p of Object.values(paths)) {
      let text = read(p).replace('TODO | TODO', 'login.cjs | test.cjs');
      text = text.replace(/(^## Owner Decisions\n)TODO:[^\n]*/, '$1No owner decisions');
      write(p, text.replaceAll('TODO', 'Login service rejects empty input.'));
    }
  };
  return { root, cli, write, read, status, paths, fill };
}

test('default depth follows impact; explicit overrides and old tasks retain their contract', t => {
  assert.deepEqual(w.routes.map(defaultDepth), ['brief', 'spec', 'architecture', 'architecture', 'brief']);
  const { root, status, read, write } = fixture(t, 'feature', 'brief');
  assert.equal(status().depth, 'brief');
  assert.deepEqual(status().documents, {});
  assert.throws(() => w.createChange(root, 'bad', 'fix', 'Task', 'unknown'), /--depth/);
  const file = '.agent-workflow/changes/login/state.json';
  const state = JSON.parse(read(file));
  w.approve(root, 'login', 'Alice');
  write(file, JSON.stringify({ ...JSON.parse(read(file)), depth: 'architecture' }));
  assert.equal(status().approval.current, false);
  write(file, JSON.stringify({ ...state, version: 2, depth: undefined }));
  w.approve(root, 'login', 'Alice');
  assert.equal(w.check(root, 'login', command).passed, true);
  w.review(root, 'login', 'Bob', 'Checked', { results });
  assert.match(w.finish(root, 'login'), /Completed locally/);
});

test('architecture documents precede checks, survive a fresh clone and invalidate stale evidence', t => {
  const { root, cli, read, write, paths, status, fill } = fixture(t);
  assert.throws(() => w.docs(root, 'login'), /Approval missing/);
  w.approve(root, 'login', 'Alice');
  assert.match(cli('docs', 'login', '--dry-run'), /Would create/);
  assert.equal(fs.existsSync(path.join(root, 'docs')), false);
  assert.match(status().documentError, /Missing or ignored/);
  assert.match(cli('docs', 'login'), /Created: docs\/adr/);
  assert.doesNotMatch(read(paths.spec), /Private notes/);
  assert.throws(() => w.check(root, 'login', command), /Fill ## Outcome/);
  fill();
  const spec = read(paths.spec);
  write(paths.spec, spec.replace('Empty input fails.', 'Always succeeds.'));
  assert.match(status().next, /Align ## Micro-Spec/);
  assert.throws(() => w.check(root, 'login', command), /Align/);
  write(paths.spec, spec.replace('test.cjs', 'missing.cjs'));
  assert.throws(() => w.check(root, 'login', command), /Git-visible/);
  write(paths.spec, spec);
  const adr = read(paths.adr);
  write(paths.adr, adr.replace('## Decision', '## Missing'));
  assert.throws(() => w.check(root, 'login', command), /Decision/);
  write(paths.adr, adr.replace('../architecture/', '../broken/'));
  assert.throws(() => w.check(root, 'login', command), /Restore the link/);
  write(paths.adr, adr);
  assert.match(cli('docs', 'login'), /Keep:/);
  assert.equal(read(paths.spec), spec);
  assert.equal(w.check(root, 'login', command).passed, true);
  assert.throws(() => w.review(root, 'login', 'Bob', 'Checked', { results: [results[0].replace('test.cjs', 'README.md')] }), /disagree/);
  w.review(root, 'login', 'Bob', 'Checked the contract', { results });
  w.finish(root, 'login');
  assert.equal(status().completion.current, true);
  const git = (...args) => execFileSync('git', args, { cwd: root });
  git('add', 'README.md', 'docs', 'login.cjs', 'test.cjs');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Docs');
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-clone-'));
  t.after(() => fs.rmSync(clone, { recursive: true, force: true }));
  git('clone', '-q', '--no-local', root, clone);
  const map = JSON.parse(execFileSync(process.execPath, [bin, 'context', 'login', '--json'], { cwd: clone }));
  assert.deepEqual(map, { start: ['README.md'], architecture: [paths.c4], adr: [paths.adr], specs: [paths.spec] });
  assert.equal(fs.existsSync(path.join(clone, '.agent-workflow')), false);
  write(paths.c4, read(paths.c4) + '\nChanged boundary.');
  assert.equal(status().completion.current, false);
  assert.throws(() => w.finish(root, 'login'), /stale/);
});

test('spec validates owner decision forks and scope guard allows generated documents', t => {
  const { root, read, write, paths, fill } = fixture(t, 'feature');
  write('.agent-workflow/changes/login/brief.md', '# Login\n\n## Allowed Files\n- login.cjs\n- test.cjs\n\n## Micro-Spec\n- MS-001: Empty input fails.\n');
  w.approve(root, 'login', 'Alice');
  w.docs(root, 'login');
  fill();
  const spec = read(paths.spec);
  write(paths.spec, spec.replace(/## Owner Decisions\n[\s\S]*?(?=\n## Scenarios)/, '## Owner Decisions\n### F1: Should login be required?\n- Situation / Ситуация: User opens app.\n'));
  assert.throws(() => w.check(root, 'login', command), /Fill Situation, Why the owner decides, Options and Recommendation for F1/);
  const fork = '## Owner Decisions\n### F1: Should login be required?\n- Situation / Ситуация: User opens app.\n- Why the owner decides / Почему решает владелец: Access changes for all users.\n- Options / Варианты: A) Require login; B) Keep guest access.\n- Recommendation / Рекомендация: A, because data is private.\n';
  write(paths.spec, spec.replace(/## Owner Decisions\n[\s\S]*?(?=\n## Scenarios)/, '## Owner Decisions\nJust some prose.\n'));
  assert.throws(() => w.check(root, 'login', command), /List decisions as ### F1 blocks/);
  const duplicate = fork + '### F1: Duplicate\n- Situation / Ситуация: Again.\n- Why the owner decides / Почему решает владелец: Same.\n- Options / Варианты: A) One.\n- Recommendation / Рекомендация: A.\n';
  write(paths.spec, spec.replace(/## Owner Decisions\n[\s\S]*?(?=\n## Scenarios)/, duplicate));
  assert.throws(() => w.check(root, 'login', command), /Duplicate decision F1/);
  write(paths.spec, spec.replace(/## Owner Decisions\n[\s\S]*?(?=\n## Scenarios)/, fork));
  assert.equal(w.check(root, 'login', command).passed, true);
  write('other.txt', 'outside');
  assert.throws(() => w.check(root, 'login', command), /Outside approved scope: other\.txt/);
});

test('legacy v3 spec documents without new sections keep working', t => {
  const { root, read, write, paths, fill } = fixture(t, 'feature');
  const stateFile = '.agent-workflow/changes/login/state.json';
  const legacy = JSON.parse(read(stateFile));
  delete legacy.specVersion;
  write(stateFile, JSON.stringify(legacy, null, 2));
  w.approve(root, 'login', 'Alice');
  w.docs(root, 'login');
  assert.doesNotMatch(read(paths.spec), /## Owner Decisions/);
  fill();
  assert.equal(w.check(root, 'login', command).passed, true);
});

test('feature requires only a spec; ignored files and symlink parents are refused', t => {
  const { root, write, paths } = fixture(t, 'feature');
  assert.deepEqual(paths, { spec: 'docs/specs/login.md' });
  w.approve(root, 'login', 'Alice');
  write('.gitignore', '/docs/\n');
  assert.throws(() => w.docs(root, 'login'), /Ignored document/);
  assert.equal(fs.existsSync(path.join(root, 'docs')), false);
  write('.gitignore', '');
  fs.symlinkSync(path.join(root, '.agent-workflow'), path.join(root, 'docs'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => w.docs(root, 'login'), /Refusing symlink/);
  assert.equal(fs.existsSync(path.join(root, '.agent-workflow/specs')), false);
});
