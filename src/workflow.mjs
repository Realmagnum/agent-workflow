import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { requirements, assess, validateResults } from './microspec.mjs';
import { clarityHints, formatHints } from './clarity.mjs';
import { MAX_NOTES_WORDS, countWords, validateNotes, ideationHints, tunnelVisionState } from './ledger.mjs';
import { depths, defaultDepth, documents, templates, verifyDocuments } from './knowledge.mjs';
import { audit, contract, gitReader, readRegular, render } from './architecture.mjs';

export const routes = ['fix', 'feature', 'product', 'cross-repo', 'infra'];
const hash = value => createHash('sha256').update(value).digest('hex');

function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr?.trim() || r.error?.message || 'Git is unavailable. Install Git and run git init in your project.');
  return r.stdout;
}

function gitVersion(root) {
  const r = spawnSync('git', ['-C', root, '--version'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function repository(cwd) {
  git(cwd, ['rev-parse', '--show-toplevel']); // Reject bare repositories.
  // --show-prefix is empty only when cwd is the repository root. This is
  // independent of path spelling, drive-letter case and 8.3 aliases on Windows.
  if (git(cwd, ['rev-parse', '--show-prefix']).trim()) throw new Error('Run this command from the Git repository root.');
  return fs.realpathSync(cwd);
}

// Never follow a symlink in workflow-owned paths, including parent directories.
export function safePath(root, relative) {
  const parts = relative.split('/');
  let current = root;
  for (const part of parts) {
    if (!part || part === '.' || part === '..') throw new Error('Unsafe workflow path.');
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (e) { if (e.code !== 'ENOENT') throw e; break; }
    if (stat.isSymbolicLink()) throw new Error(`Refusing symlink: ${current}`);
  }
  return path.join(root, ...parts);
}

function hashFile(digest, file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) digest.update(buffer.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
}

function atomic(file, value) {
  replaceFile(file, JSON.stringify(value, null, 2) + '\n');
}

function replaceFile(file, content, mode = 0o600) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  const options = mode === null ? { flag: 'wx' } : { flag: 'wx', mode };
  try { fs.writeFileSync(tmp, content, options); fs.renameSync(tmp, file); }
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}

function validSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 64;
}

function slugPath(root, slug) {
  if (!validSlug(slug)) throw new Error('Use a short lowercase name, e.g. fix-login (max 64 characters).');
  return safePath(root, `.agent-workflow/changes/${slug}`);
}

export function fingerprint(root, regularFiles, snapshot) {
  const gitlinks = new Map();
  for (const record of git(root, ['ls-files', '-s', '-z']).split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, oid] = record.slice(0, tab).split(' ');
    if (mode === '160000') gitlinks.set(record.slice(tab + 1), oid);
  }
  const files = [...new Set(git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean))].sort();
  const digest = createHash('sha256');
  for (const file of files) {
    if (file.startsWith('.agent-workflow/changes/') || file === '.agent-workflow/lock') continue;
    digest.update(JSON.stringify(file));
    let descriptor;
    if (gitlinks.has(file)) {
      // A submodule is an index gitlink. Its worktree is a separate repository;
      // record the pinned commit instead of reading arbitrary nested files.
      descriptor = `gitlink:${gitlinks.get(file)}`;
    } else {
      const full = path.join(root, file);
      let stat;
      try { stat = fs.lstatSync(full); } catch (e) { if (e.code !== 'ENOENT') throw e; descriptor = 'deleted'; }
      if (!descriptor) {
        if (stat.isSymbolicLink()) descriptor = 'link:' + fs.readlinkSync(full);
        else if (stat.isFile()) {
          regularFiles?.add(file);
          // Frame binary contents separately: embedded NULs must not look like file boundaries.
          const contents = createHash('sha256');
          hashFile(contents, full);
          descriptor = `file:${stat.mode & 0o111}:${contents.digest('hex')}`;
        }
        else if (stat.isDirectory()) throw new Error(`Unexpected directory ${file} cannot be fingerprinted. Run a separate workflow inside that repository.`);
        else throw new Error(`Unsupported source file: ${file}`);
      }
    }
    snapshot?.set(file, descriptor);
    digest.update(descriptor);
    if (descriptor === 'deleted') continue;
    digest.update('\0');
  }
  return digest.digest('hex');
}

export function skillText() {
  return fs.readFileSync(new URL('../skills/agent-workflow/SKILL.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}

const skillV010 = 'd17f439865d352d00cfd3baa2349197643df2e5da237f16126697a58bf8effe8';
const skillV020 = '3fd5566be50e6440279d1eb24f2a8399dc0654e603141741f6777a1eaded9f10';
const skillV030 = 'ffd2fe63ef87c0101747d1086d09c42268a1b86724b91b5220242410f1587290';
const skillV040 = '2c9b50986c75ffa48c08c3488c300d683277b6626a8909141bc5e1b8ed6b01e2';
const publishedV040 = 'bf05c0a0cfed9286d388c037ecf601a715122c00adffbe4034c856b93eb86a8f';
const skillV050 = 'bd1f3e1202daf5c9552b3b09f95ca8b8870abc63abcb630260d474df3b908c8d';
const skillV060 = 'da634d48134fe0de477c4796a3b6b10b2a24a3a348804b4027e69f63519a8459';
const skillV070 = '3d47373891fe6fb18803013f47ecd02235a92607a71c5929fb33f1d0d4ce1260';
const skillV080 = '14601e9d68ac6d9dba019f58bf0ced9e2188d5b81be08349fbf698d197cb8819';
const skillV081 = 'd75dd28ef5c05ae94873b2acb24d418b5b8100201c502581e4a4b00c3b6b632b';
const skillV082 = '81decb31a2f2b51386c86930166221c7850ac18e63a54bf5925c0913aa30aeb5';
const configText = tool => JSON.stringify({ version: 1, tool }, null, 2) + '\n';

export function init(root, tool = 'generic', dryRun = false, options = {}) {
  const update = options.update === true;
  const dirs = { generic: '.agents/skills', opencode: '.opencode/skills', claude: '.claude/skills', codex: '.agents/skills' };
  if (!Object.hasOwn(dirs, tool)) throw new Error('Choose --tool opencode, claude, codex or generic.');
  const entries = [
    ['.agent-workflow/config.json', configText(tool)],
    ['.agent-workflow/.gitignore', '/changes/\n/lock\n'],
    [`${dirs[tool]}/agent-workflow/SKILL.md`, skillText()],
  ];
  const replacements = new Map();
  for (const [relative, content] of entries) {
    const dest = safePath(root, relative);
    if (!fs.existsSync(dest)) continue;
    if (!fs.lstatSync(dest).isFile()) throw new Error(`Existing path is not a regular file: ${relative}. Nothing was overwritten.`);
    const original = fs.readFileSync(dest, 'utf8');
    const text = original.replaceAll('\r\n', '\n');
    if (text === content) continue;
    const known = relative === '.agent-workflow/config.json'
      ? Object.keys(dirs).some(name => text === configText(name))
      : relative.endsWith('/SKILL.md') && [skillV010, skillV020, skillV030, skillV040, publishedV040, skillV050, skillV060, skillV070, skillV080, skillV081, skillV082].includes(hash(text));
    if (!known || !update) throw new Error(`Existing file differs: ${relative}. Nothing was overwritten. ${known ? 'Use --update to refresh generated files.' : 'Preserve your edits and merge manually.'}`);
    replacements.set(relative, original);
  }
  if (!dryRun) for (const [relative, content] of entries) {
    const dest = safePath(root, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, content, { flag: 'wx' });
    else if (replacements.has(relative)) {
      if (fs.readFileSync(dest, 'utf8') !== replacements.get(relative)) throw new Error(`File changed during init: ${relative}. Inspect it and retry.`);
      replaceFile(dest, content, null);
    }
  }
  return entries.map(([file]) => `${dryRun ? 'Would ensure' : 'Ready'}: ${file}`).join('\n') + '\nRuntime logs and lock are ignored by .agent-workflow/.gitignore; config stays visible to Git. Use --update to refresh generated files or switch --tool.';
}

const heldLocks = new Map();
function ownsLock(root, token) {
  try { return JSON.parse(fs.readFileSync(safePath(root, '.agent-workflow/lock'), 'utf8')).token === token; }
  catch { return false; }
}

export function withLock(root, fn) {
  const dir = safePath(root, '.agent-workflow');
  if (!fs.existsSync(path.join(dir, 'config.json'))) throw new Error('Run init first.');
  safePath(root, '.agent-workflow/config.json');
  const lock = safePath(root, '.agent-workflow/lock');
  const token = randomUUID();
  let fd;
  try { fd = fs.openSync(lock, 'wx'); }
  catch (e) { if (e.code !== 'EEXIST') throw e; throw new Error('Another operation holds .agent-workflow/lock. If interrupted, confirm no command is running before removing this lock manually.'); }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token }));
    // Do not hold an open handle while fn() runs: on Windows it can block a
    // command (for example git clean) from removing an ignored runtime file.
    fs.closeSync(fd);
    fd = null;
    heldLocks.set(root, token);
    return fn();
  } finally {
    heldLocks.delete(root);
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
    // Only remove our own lock; a check command may have deleted or replaced it.
    try {
      if (ownsLock(root, token)) fs.unlinkSync(lock);
    } catch {}
  }
}

const translit = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function suggestSlug(root, title) {
  if (!title?.trim()) throw new Error('Provide --title describing the desired outcome.');
  let base = [...title.toLowerCase()].map(ch => translit[ch] ?? ch).join('')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '');
  if (!base) base = 'change';
  let candidate = base;
  let n = 2;
  while (fs.existsSync(path.join(root, '.agent-workflow/changes', candidate))) {
    candidate = `${base.slice(0, Math.max(1, 63 - String(n).length))}-${n++}`;
  }
  return candidate;
}

function cleanTitle(value) {
  const title = value?.trim();
  if (!title) throw new Error('Provide --title describing the desired outcome.');
  if (/[\r\n\x00-\x1f\x7f]/.test(title)) throw new Error('Title must be a single line without control characters.');
  return title;
}

export function createChange(root, slug, route, title, depth = defaultDepth(route)) {
  if (!routes.includes(route)) throw new Error('Choose --route ' + routes.join(', ') + '.');
  if (!depths.includes(depth)) throw new Error('Choose --depth brief, spec or architecture.');
  const clean = cleanTitle(title);
  const architecture = fs.existsSync(path.join(root, contract));
  const dir = slugPath(root, slug);
  if (fs.existsSync(dir)) throw new Error(`Change ${slug} already exists. Use status ${slug}.`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief.md'), `# ${clean}\n\nRoute: ${route}\n\n## Outcome / Результат\nName the user and the visible change. Use the same names throughout.\n\n## Scope / Границы\nWhat changes, and what must not change?\n\n${route === 'fix' ? '## Approaches / Варианты решения\nOptional for tricky bugs. Before editing, list 2–3 distinct approaches in prose (no code blocks) with edge cases and trade-offs.\n\n' : ''}## Micro-Spec\n- MS-001: \n\n## Checks / Проверки\nFor each ID: state the condition. Give one action per step. State the expected result.\nCopy the exact command from the project. Reject zero tests. Mark unknowns for clarification.\n\n## Allowed Files / Разрешённые файлы\nOptional scope guard. After approval, list one project-relative path or glob per line starting with "- ". Edits outside the list block check. Workflow documents created by docs are allowed automatically. Leave empty to disable.\n\n## States and recovery / Состояния и восстановление\nInclude cancellation, retries, concurrency and interruption where relevant.\n\n## Risks / Риски\nPut warnings before risky steps. State when to stop. Describe rollback.\n${route === 'infra' ? '\nInfrastructure route: preparation and dry-run only. Completion does not authorize applying changes.\n' : ''}`, { flag: 'wx' });
  atomic(path.join(dir, 'state.json'), { version: 3, specVersion: 2, depth, architecture, slug, route, title: clean, events: [{ type: 'created', at: new Date().toISOString() }] });
  return `Created ${slug}. Depth: ${depth}. Edit .agent-workflow/changes/${slug}/brief.md. Write one observable result per ID. Run status ${slug} before requesting approval.`;
}

function validateState(state, slug) {
  if (![1, 2, 3].includes(state.version) || state.slug !== slug || !routes.includes(state.route) || !Array.isArray(state.events)) throw new Error('Unsupported or invalid change state.');
  if (state.version === 3 ? !depths.includes(state.depth) : state.depth !== undefined) throw new Error('Invalid change depth. Restore state.json.');
  for (const key of ['approval', 'check', 'review', 'completion', 'abandoned', 'notes']) {
    if (state[key] !== undefined && (state[key] === null || typeof state[key] !== 'object' || Array.isArray(state[key]))) throw new Error('Unsupported or invalid change state.');
  }
  if (state.consecutiveCheckFailures !== undefined && (!Number.isInteger(state.consecutiveCheckFailures) || state.consecutiveCheckFailures < 0)) {
    throw new Error('Invalid consecutiveCheckFailures in state.json.');
  }
  if (state.approval !== undefined && typeof state.approval.by !== 'string') throw new Error('Invalid approval in state.json.');
  if (state.review !== undefined && (typeof state.review.by !== 'string' || typeof state.review.note !== 'string')) throw new Error('Invalid review in state.json.');
  if (state.abandoned !== undefined && typeof state.abandoned.reason !== 'string') throw new Error('Invalid abandonment in state.json.');
}

function load(root, slug) {
  const dir = slugPath(root, slug);
  if (!fs.existsSync(safePath(root, '.agent-workflow/config.json'))) throw new Error('Not initialized. Run init first.');
  const stateFile = safePath(root, `.agent-workflow/changes/${slug}/state.json`);
  if (!fs.existsSync(stateFile)) throw new Error(`Change ${slug} was not found. Run status to list changes.`);
  let state;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
  catch { throw new Error(`Change ${slug} has an unreadable state.json. Restore it or create a new change.`); }
  validateState(state, slug);
  const briefFile = safePath(root, `.agent-workflow/changes/${slug}/brief.md`);
  if (!fs.existsSync(briefFile)) throw new Error(`Change ${slug} is incomplete: brief.md is missing.`);
  const brief = fs.readFileSync(briefFile, 'utf8');
  const briefHash = hash(state.version === 3 ? JSON.stringify([state.route, state.depth, brief]) : brief);
  return { root, dir, state, brief, briefHash };
}

export function validate(root, options = {}) {
  if (options.json && options.render) throw new Error('Choose --json or --render.');
  const report = audit(gitReader(root, options.staged, safePath));
  if (options.json) return JSON.stringify(report, null, 2);
  if (options.render) return render(report);
  return [`Architecture OK: ${report.components.length} components, ${report.rules} rules.`, ...report.warnings.map(w => `WARNING: ${w}`)].join('\n');
}

function architectureReport(ctx, files) {
  if (ctx.state.version !== 3) return null;
  if (!ctx.state.architecture && !files.has(contract) && !fs.existsSync(path.join(ctx.root, contract))) return null;
  return audit(file => {
    if (!files.has(file)) throw new Error(`Missing architecture input: ${file}. Check Git visibility.`);
    return readRegular(safePath(ctx.root, file));
  });
}

export function context(root, slug, json = false) {
  // Discover paths without reading document bodies or requiring a local runtime.
  if (slug && !validSlug(slug)) throw new Error('Use a short lowercase topic name, e.g. fix-login.');
  const paths = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'README.md', 'AGENTS.md', 'docs', ':(glob)**/AGENTS.md']).split('\0');
  const visible = [...new Set(paths)].filter(p => /^(?:(?:.+\/)?AGENTS\.md|README\.md|docs\/(?:README\.md|(?:specs|architecture|adr)\/.+\.md))$/.test(p))
    .filter(p => {
      try { return fs.lstatSync(safePath(root, p)).isFile(); } catch { return false; }
    }).sort();
  const index = visible.filter(p => !/^docs\/(architecture|adr|specs)\//.test(p));
  const map = { start: index };
  if (paths.includes(contract) && fs.lstatSync(safePath(root, contract), { throwIfNoEntry: false })?.isFile()) map.start.push(contract);
  for (const kind of ['architecture', 'adr', 'specs']) {
    const entries = visible.filter(p => p.startsWith(`docs/${kind}/`));
    map[kind] = slug ? entries.filter(p => p === `docs/${kind}/${slug}.md` || p.endsWith('/README.md')) : entries;
  }
  if (slug) {
    const notesRel = `.agent-workflow/changes/${slug}/notes.md`;
    try {
      if (fs.lstatSync(safePath(root, notesRel), { throwIfNoEntry: false })?.isFile()) {
        map.notes = [notesRel];
      }
    } catch {}
  }
  if (json) return JSON.stringify(map, null, 2);
  return Object.entries(map).map(([key, entries]) => `${key}: ${entries.join(', ') || '—'}`).join('\n');
}

export function docs(root, slug, dryRun = false) {
  const ctx = load(root, slug);
  approved(ctx);
  if (!documents(ctx.state).spec) throw new Error('This change uses only the local brief.');
  const plan = Object.entries(templates(ctx.state, ctx.brief)).map(([file, text]) => {
    const dest = safePath(root, file);
    const keep = fs.existsSync(dest);
    if (keep && !fs.lstatSync(dest).isFile()) throw new Error(`Not a regular file: ${file}`);
    if (gitCheckIgnore(root, file)) throw new Error(`Ignored document: ${file}. Check Git rules.`);
    return { file, text, dest, keep };
  });
  if (!dryRun) for (const { file, text, dest, keep } of plan) {
    if (keep) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(safePath(root, file), text, { flag: 'wx' });
  }
  return plan.map(p => `${p.keep ? 'Keep' : dryRun ? 'Would create' : 'Created'}: ${p.file}`).join('\n') + '\nFill TODO fields and inspect the diff before check. Include the documents in Git with the code.';
}

function verifyKnowledge(ctx, files, results) {
  verifyDocuments(ctx, files, file => fs.readFileSync(safePath(ctx.root, file), 'utf8'), results);
}

function save(ctx, type) {
  ctx.state.events.push({ type, at: new Date().toISOString(), ...(type.startsWith('check-') ? { run: ctx.state.check.run } : {}) });
  atomic(path.join(ctx.dir, 'state.json'), ctx.state);
}

function ensureActive(ctx) {
  if (ctx.state.abandoned) throw new Error('Change is abandoned. Create a new change for a replacement.');
}

function approved(ctx) {
  ensureActive(ctx);
  if (ctx.state.approval?.briefHash !== ctx.briefHash) throw new Error('Approval missing or stale. Ask the user to approve the current brief.');
}

function identity(value) { if (!value?.trim()) throw new Error('Provide --by with the actual approver/reviewer name.'); return value.trim(); }

function parseScope(brief) {
  const parts = brief.replaceAll('\r\n', '\n').split(/^##[ \t]+Allowed Files(?:[ \t]*\/[ \t]*Разрешённые файлы)?[ \t]*$/m);
  if (parts.length === 1) return [];
  if (parts.length > 2) throw new Error('Use one ## Allowed Files section in brief.md.');
  const patterns = [];
  for (const raw of parts[1].split(/^#{1,2}[ \t]/m, 1)[0].split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('- ')) continue;
    const pattern = line.slice(2).trim().replace(/^`|`$/g, '');
    if (!pattern) continue;
    if (/\s|[\x00-\x1f\x7f\\:]/.test(pattern) || pattern.startsWith('/') || pattern.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
      throw new Error(`Invalid ## Allowed Files entry: ${line}. Use one project-relative path or glob per line, without spaces or traversal.`);
    }
    patterns.push(pattern);
  }
  return [...new Set(patterns)];
}

function patternRegex(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') { source += '(?:.*/)?'; i += 2; } else { source += '.*'; i += 1; }
      } else source += '[^/]*';
    } else if (char === '?') source += '[^/]';
    else source += /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
  }
  return new RegExp(`^${source}$`);
}

function scopeViolations(ctx, snapshot) {
  const approval = ctx.state.approval;
  if (!approval?.scope?.length || approval.briefHash !== ctx.briefHash) return [];
  const baseline = approval.baseline ?? {};
  const generated = new Set(Object.values(documents(ctx.state)));
  const patterns = approval.scope.map(patternRegex);
  const allowed = file => generated.has(file) || patterns.some(expression => expression.test(file));
  const violations = new Set();
  for (const [file, digest] of snapshot) {
    const previous = Object.hasOwn(baseline, file) ? baseline[file] : undefined;
    if (previous !== digest && !allowed(file)) violations.add(file);
  }
  for (const file of Object.keys(baseline)) {
    if (!snapshot.has(file) && !allowed(file)) violations.add(file);
  }
  return [...violations].sort();
}

export function approve(root, slug, by) {
  const ctx = load(root, slug);
  ensureActive(ctx);
  const approver = identity(by);
  const scope = parseScope(ctx.brief);
  const baseline = new Map();
  if (scope.length) fingerprint(root, undefined, baseline);
  ctx.state.approval = { by: approver, briefHash: ctx.briefHash, at: new Date().toISOString() };
  if (scope.length) Object.assign(ctx.state.approval, { scope, baseline: Object.fromEntries(baseline) });
  ctx.state.consecutiveCheckFailures = 0;
  const hints = [
    ...(ctx.state.version >= 2 ? clarityHints(requirements(ctx.brief)) : []),
    ...ideationHints(ctx.brief, ctx.state.route),
  ];
  delete ctx.state.check; delete ctx.state.review; delete ctx.state.completion;
  save(ctx, 'approved');
  const prepare = documents(ctx.state).spec ? ` Run docs ${slug} and complete the documents.` : '';
  const guard = scope.length ? ` Scope guard: ${scope.length} pattern(s).` : '';
  return `Approval recorded for this brief version.${guard}${prepare} Implement the change, then run check.` + formatHints(hints);
}

export function abandon(root, slug, reason) {
  const ctx = load(root, slug);
  if (ctx.state.abandoned) throw new Error('Change is already abandoned.');
  if (!reason?.trim()) throw new Error('Provide --reason for abandoning the change.');
  ctx.state.abandoned = { reason: reason.trim(), at: new Date().toISOString() };
  delete ctx.state.completion;
  save(ctx, 'abandoned');
  return 'Change marked as abandoned. Evidence and brief are retained for history.';
}

export function check(root, slug, command, options = {}) {
  const timeoutSeconds = options.timeout === undefined ? 120 : options.timeout;
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 3600) throw new Error('Timeout must be an integer between 1 and 3600 seconds.');
  const token = heldLocks.get(root);
  if (!token) return withLock(root, () => check(root, slug, command, options));
  if (!ownsLock(root, token)) throw new Error('Workflow lock lost. Inspect status before retrying.');
  const ctx = load(root, slug); approved(ctx);
  if (!command.length) throw new Error('Provide an explicit command after --, e.g. -- node --test.');
  const files = new Set();
  const snapshot = new Map();
  const before = fingerprint(root, files, snapshot);
  const outside = scopeViolations(ctx, snapshot);
  if (outside.length) throw new Error(`Outside approved scope: ${outside.join(', ')}. Update ## Allowed Files in brief and request approval, or revert the extra edits.`);
  const architecture = architectureReport(ctx, files);
  verifyKnowledge(ctx, files);
  const id = randomUUID();
  const relative = `.agent-workflow/changes/${slug}/runs/${id}`;
  const runDir = safePath(root, relative); fs.mkdirSync(runDir, { recursive: true });
  const environment = { node: process.version, platform: process.platform, arch: process.arch, git: gitVersion(root), cwd: root };
  ctx.state.check = { version: 1, status: 'running', fingerprint: before, beforeFingerprint: before, briefHash: ctx.briefHash, command, run: relative, startedAt: new Date().toISOString(), timeoutSeconds, environment };
  fs.writeFileSync(path.join(runDir, 'start.json'), JSON.stringify(ctx.state.check, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  delete ctx.state.review; delete ctx.state.completion;
  save(ctx, 'check-started');
  const result = spawnSync(command[0], command.slice(1), {
    cwd: root, encoding: 'buffer', shell: false,
    timeout: timeoutSeconds * 1000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024,
    detached: process.platform !== 'win32',
  });
  if (process.platform !== 'win32' && result.pid && result.error?.code === 'ETIMEDOUT') {
    try { process.kill(-result.pid, 'SIGKILL'); } catch {}
  }
  if (!fs.existsSync(runDir)) throw new Error('Workflow runtime files disappeared during the check (for example, git clean -fdx). Evidence is not usable; restore the change or create a new one.');
  const stateFile = safePath(root, `.agent-workflow/changes/${slug}/state.json`);
  if (!fs.existsSync(stateFile)) throw new Error('Workflow state disappeared during the check. Evidence is not usable; restore the change or create a new one.');
  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout ?? '');
  let stderr = Buffer.isBuffer(result.stderr) ? result.stderr : Buffer.from(result.stderr ?? '');
  if (result.error) {
    const note = Buffer.from(`${stderr.length ? '\n' : ''}${result.error.message}`);
    stderr = Buffer.concat([stderr, note]);
  }
  safePath(root, `${relative}/stdout.log`); safePath(root, `${relative}/stderr.log`);
  fs.writeFileSync(path.join(runDir, 'stdout.log'), stdout, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(path.join(runDir, 'stderr.log'), stderr, { flag: 'wx', mode: 0o600 });
  const after = fingerprint(root);
  let latest;
  try { latest = load(root, slug); }
  catch (e) { throw new Error(`Change brief/state became unusable during the check: ${e.message}`); }
  const lockIntact = ownsLock(root, token);
  if (JSON.stringify(latest.state) !== JSON.stringify(ctx.state)) throw new Error('State changed during check. Inspect status before retrying.');
  if (architecture) ctx.state.check.architectureWarnings = architecture.warnings;
  const passed = result.status === 0 && !result.error && before === after && latest.briefHash === ctx.briefHash && lockIntact;
  ctx.state.check = {
    ...ctx.state.check, status: passed ? 'passed' : 'failed', afterFingerprint: after,
    exitCode: result.status, signal: result.signal, error: result.error?.message || null, at: new Date().toISOString(),
    sourceUnchanged: before === after, briefUnchanged: latest.briefHash === ctx.briefHash, lockIntact,
    stdoutHash: hash(stdout), stderrHash: hash(stderr),
  };
  const record = JSON.stringify(ctx.state.check, null, 2) + '\n';
  fs.writeFileSync(safePath(root, `${relative}/result.json`), record, { flag: 'wx', mode: 0o600 });
  ctx.state.check.recordHash = hash(record);
  ctx.state.consecutiveCheckFailures = passed ? 0 : (ctx.state.consecutiveCheckFailures ?? 0) + 1;
  const tv = tunnelVisionState(ctx.state);
  safePath(root, `.agent-workflow/changes/${slug}/state.json`);
  if (lockIntact) {
    if (!ownsLock(root, token)) throw new Error('Workflow lock lost. Inspect status before retrying.');
    save(ctx, 'check-' + ctx.state.check.status);
  }
  const tvNote = !passed && tv.triggered
    ? `\nTunnel-vision guard (${tv.consecutiveFailures} consecutive failed checks): ${tv.guidance}`
    : '';
  return { passed, message: `Check ${ctx.state.check.status}. Logs: ${relative}\n${before !== after ? 'Source changed during the command; run a read-only check again.\n' : ''}${!lockIntact ? 'The workflow lock was removed or replaced during the check; evidence is rejected.\n' : ''}Exit zero does not prove test coverage. Inspect the test count and scenarios.${tvNote}` };
}

export function notes(root, slug, options = {}) {
  const notesRel = `.agent-workflow/changes/${slug}/notes.md`;
  const notesFile = safePath(root, notesRel);
  const isWrite = options.text !== undefined || options.file !== undefined || Boolean(options.clear);
  const ctx = load(root, slug);
  if (!isWrite) {
    const exists = fs.existsSync(notesFile);
    const text = exists ? fs.readFileSync(notesFile, 'utf8') : '';
    const words = exists ? countWords(text) : 0;
    const revision = ctx.state.notes?.revision ?? (exists ? 1 : 0);
    const updatedAt = ctx.state.notes?.updatedAt ?? null;
    if (options.json) {
      return { slug, exists, path: notesRel, words, maxWords: MAX_NOTES_WORDS, revision, updatedAt, text };
    }
    return exists
      ? `Notes for ${slug} (${words}/${MAX_NOTES_WORDS} words, rev ${revision}):\n\n${text.trimEnd()}`
      : `No notes recorded for ${slug}.`;
  }
  ensureActive(ctx);
  if (options.clear && (options.text !== undefined || options.file !== undefined)) {
    throw new Error('Cannot combine --clear with --text or --file.');
  }
  if (options.text !== undefined && options.file !== undefined) {
    throw new Error('Choose either --text or --file, not both.');
  }
  if (options.clear) {
    if (fs.existsSync(notesFile)) fs.unlinkSync(notesFile);
    delete ctx.state.notes;
    save(ctx, 'notes-cleared');
    return `Notes cleared for ${slug}.`;
  }
  const raw = options.text !== undefined
    ? options.text
    : fs.readFileSync(safePath(root, options.file), 'utf8');
  const validated = validateNotes(raw, {
    truncate: Boolean(options.truncate),
    stripCode: Boolean(options.stripCode),
  });
  replaceFile(notesFile, validated.text + '\n');
  const revision = (ctx.state.notes?.revision ?? 0) + 1;
  ctx.state.notes = {
    words: validated.words,
    maxWords: MAX_NOTES_WORDS,
    revision,
    updatedAt: new Date().toISOString(),
  };
  ctx.state.consecutiveCheckFailures = 0;
  save(ctx, 'notes-updated');
  return `Notes overwritten for ${slug} (${validated.words}/${MAX_NOTES_WORDS} words, rev ${revision}). Consecutive check-failure counter reset.`;
}

function evidencePresent(ctx) {
  const check = ctx.state.check;
  if (typeof check?.run !== 'string' || !check.run.startsWith(`.agent-workflow/changes/${ctx.state.slug}/runs/`)) return false;
  try {
    return hash(fs.readFileSync(safePath(ctx.root, `${check.run}/result.json`))) === check.recordHash
      && hash(fs.readFileSync(safePath(ctx.root, `${check.run}/stdout.log`))) === check.stdoutHash
      && hash(fs.readFileSync(safePath(ctx.root, `${check.run}/stderr.log`))) === check.stderrHash;
  } catch { return false; }
}

function currentCheck(ctx, fp) {
  if (ctx.state.check?.status !== 'passed' || ctx.state.check.fingerprint !== fp || ctx.state.check.briefHash !== ctx.briefHash || ctx.state.check.lockIntact === false || !evidencePresent(ctx)) throw new Error('Passing check missing or stale (including missing/changed logs). Run check on the current code and brief.');
}

export function review(root, slug, by, note, options = {}) {
  const ctx = load(root, slug); approved(ctx);
  const files = new Set();
  const fp = fingerprint(root, files); currentCheck(ctx, fp);
  if (!note?.trim()) throw new Error('Provide --note with the independent reviewer findings.');
  const reviewer = identity(by);
  const self = options.self === true;
  if (!self && reviewer.toLowerCase() === ctx.state.approval.by.toLowerCase()) throw new Error('Use an independent reviewer, different from the recorded approver, or pass --self to explicitly record a self-review. Identity is an attestation, not authentication.');
  ctx.state.review = { by: reviewer, note, fingerprint: fp, briefHash: ctx.briefHash, at: new Date().toISOString(), self };
  if (architectureReport(ctx, files)) {
    if (!options.architectureNote?.trim()) throw new Error('Provide --architecture-note with affected dependencies, risks and evidence.');
    ctx.state.review.architectureNote = options.architectureNote.trim();
  } else if (options.architectureNote !== undefined) throw new Error(`No active ${contract} for this change.`);
  let incomplete = [];
  if (ctx.state.version >= 2) {
    const results = assess(requirements(ctx.brief), options.results ?? [], files);
    verifyKnowledge(ctx, files, results);
    Object.assign(ctx.state.review, { results, recordHash: ctx.state.check.recordHash });
    incomplete = results.filter(r => r.outcome !== 'verified').map(r => r.id);
  } else if (options.results?.length) throw new Error('Legacy change: create a new change to use Micro-Spec.');
  delete ctx.state.completion; save(ctx, 'reviewed');
  const hints = formatHints(clarityHints(ctx.state.review.results ?? []));
  const receipt = self ? 'Self-review recorded (independence is not verified).' : 'Review recorded.';
  if (incomplete.length) return `${receipt} Finish blocked: ${incomplete.join(', ')}. Resolve gaps, then check and review again.${hints}`;
  return `${receipt}${hints} Run finish to validate local completion.`;
}

export function finish(root, slug) {
  const ctx = load(root, slug); approved(ctx);
  const files = new Set();
  const fp = fingerprint(root, files); currentCheck(ctx, fp);
  if (ctx.state.review?.fingerprint !== fp || ctx.state.review.briefHash !== ctx.briefHash) throw new Error('Independent review missing or stale. Request review of the current version.');
  if (architectureReport(ctx, files) && !ctx.state.review.architectureNote?.trim()) throw new Error('Repeat review with --architecture-note.');
  const report = microReport(ctx, true, files);
  if (report.error) throw new Error(report.error);
  const pending = pendingIds(report);
  if (pending.length) throw new Error(`Not verified: ${pending.join(', ')}. Resolve gaps and repeat review.`);
  ctx.state.completion = { fingerprint: fp, briefHash: ctx.briefHash, at: new Date().toISOString() };
  save(ctx, 'completed');
  const self = ctx.state.review?.self === true;
  if (ctx.state.route === 'infra') return `Preparation completed locally${self ? ' (self-reviewed; independence not verified)' : ''}. Applying infrastructure changes is NOT authorized.`;
  return `Completed locally${self ? ' (self-reviewed; independence not verified)' : ''}. ${self ? 'Merge, publication and deployment require separate actions and permission.' : 'Merge, publication and deployment are separate actions requiring permission.'}`;
}

function microReport(ctx, current, files) {
  if (ctx.state.version === 1) return { items: [] };
  let specs;
  try { specs = requirements(ctx.brief); }
  catch (error) { return { items: [], error: error.message }; }
  const { review, check } = ctx.state;
  const items = specs.map(spec => ({ ...spec, outcome: review ? 'stale' : 'pending' }));
  if (!current) return { items };
  try {
    if (review.recordHash !== check.recordHash) throw new Error('Check run changed. Repeat review.');
    const results = validateResults(specs, review.results, files);
    verifyKnowledge(ctx, files, results);
    return { items: specs.map((spec, i) => ({ ...spec, ...results[i] })) };
  } catch (error) { return { items, error: error.message }; }
}

function pendingIds(report) {
  return report.items.filter(r => r.outcome !== 'verified').map(r => r.id);
}

function nextAction(state, flags) {
  if (flags.abandoned) return 'Abandoned. Create a new change if needed.';
  if (state.check?.status === 'running') return 'Inspect the running or interrupted check, logs and external effects before retrying.';
  if (flags.architectureError) return flags.architectureError;
  if (flags.report.error) return flags.report.error;
  if (!flags.validApproval) return 'Request approval of the current brief.';
  if (flags.documentError) return flags.documentError;
  if (flags.scopeError) return flags.scopeError;
  if (state.check?.status === 'failed') {
    if (flags.tunnelVision?.triggered) {
      return `Tunnel-vision guard (${flags.tunnelVision.consecutiveFailures} consecutive failed checks): rewrite notes for ${state.slug} with disproven hypotheses and switch approach (or escalate to the owner).`;
    }
    return 'Inspect the failed check and its logs. Fix the cause within scope. Repeat check.';
  }
  if (!flags.validCheck) return state.check ? 'Inspect stale or missing evidence. Repeat check on the current code.' : 'Implement, then run check.';
  if (!flags.validReview) return 'Request independent review (or explicitly record self-review).' + (flags.architecture ? ' Include --architecture-note.' : '');
  if (flags.pendingIds.length) return `Resolve ${flags.pendingIds.join(', ')}. Repeat check if needed. Repeat review.`;
  if (!flags.complete) return 'Run finish.';
  return state.route === 'infra' ? 'Preparation complete. Applying changes is NOT authorized.' : 'No local steps left. Publication/deploy is separate.';
}

function statusFlags(ctx, fp, files, snapshot) {
  const validApproval = ctx.state.approval?.briefHash === ctx.briefHash;
  const validCheck = validApproval && ctx.state.check?.status === 'passed' && ctx.state.check.fingerprint === fp && ctx.state.check.briefHash === ctx.briefHash && ctx.state.check.lockIntact !== false && evidencePresent(ctx);
  const current = validCheck && ctx.state.review?.fingerprint === fp && ctx.state.review.briefHash === ctx.briefHash;
  const report = microReport(ctx, current, files);
  let documentError = null;
  if (validApproval && !current) {
    try { verifyKnowledge(ctx, files); } catch (error) { documentError = error.message; }
  }
  const scope = validApproval && snapshot ? scopeViolations(ctx, snapshot) : [];
  const scopeError = scope.length ? `Outside approved scope: ${scope.join(', ')}. Update ## Allowed Files in brief and request approval, or revert the extra edits.` : null;
  let architecture = null, architectureError = null;
  try {
    architecture = architectureReport(ctx, files);
    if (architecture && current && !ctx.state.review.architectureNote?.trim()) architectureError = 'Repeat review with --architecture-note.';
  } catch (error) { architectureError = error.message; }
  const validReview = current && !report.error && !architectureError;
  const pending = pendingIds(report);
  const complete = validReview && !pending.length && ctx.state.completion?.fingerprint === fp && ctx.state.completion.briefHash === ctx.briefHash;
  const abandoned = Boolean(ctx.state.abandoned);
  const tunnelVision = tunnelVisionState(ctx.state);
  const ideation = ideationHints(ctx.brief, ctx.state.route);
  const notesRel = `.agent-workflow/changes/${ctx.state.slug}/notes.md`;
  let notesExists = false;
  try { notesExists = fs.lstatSync(safePath(ctx.root, notesRel), { throwIfNoEntry: false })?.isFile() ?? false; } catch {}
  const notesMeta = {
    exists: notesExists,
    path: notesRel,
    words: notesExists ? (ctx.state.notes?.words ?? countWords(fs.readFileSync(safePath(ctx.root, notesRel), 'utf8'))) : 0,
    maxWords: MAX_NOTES_WORDS,
    revision: ctx.state.notes?.revision ?? (notesExists ? 1 : 0),
    updatedAt: ctx.state.notes?.updatedAt ?? null,
  };
  const flags = { validApproval, validCheck, validReview, complete, abandoned, report, documentError, scopeError, architecture, architectureError, pendingIds: pending, hints: clarityHints(report.items), ideationHints: ideation, tunnelVision, notes: notesMeta };
  return { ...flags, next: nextAction(ctx.state, flags) };
}

function statusEntry(root, slug, fp, files, snapshot) {
  const ctx = load(root, slug);
  const f = statusFlags(ctx, fp, files, snapshot);
  const details = f.report.items.map(r => `${r.id} ${r.outcome}: ${r.behavior}${r.observation ? ` — ${r.code} | ${r.test} | ${r.observation}` : ''}`);
  const reviewText = f.validReview ? (ctx.state.review?.self ? 'current (self-attested)' : 'current') : 'missing/stale';
  const checkText = f.validCheck ? 'passed/current' : ctx.state.check?.status === 'running' ? 'interrupted/running — inspect before retry' : 'missing/failed/stale';
  return [
    `${slug} (${ctx.state.route}): ${ctx.state.title}`,
    ...(ctx.state.depth ? [`Depth: ${ctx.state.depth} ${Object.values(documents(ctx.state)).join(' ')}`.trim()] : []),
    ...(f.abandoned ? [`Abandoned: ${ctx.state.abandoned.reason}`] : []),
    `Approval: ${f.validApproval ? 'current' : 'missing/stale'}; check: ${checkText}; review: ${reviewText}; completion: ${f.complete ? 'current' : 'not current'}`,
    ...details,
    ...(f.scopeError ? [`Scope: ${f.scopeError}`] : []),
    ...(f.notes.exists ? [`Notes: ${f.notes.words}/${f.notes.maxWords} words (rev ${f.notes.revision})`] : []),
    ...(f.tunnelVision.triggered ? [`Tunnel-vision guard: ${f.tunnelVision.consecutiveFailures} consecutive failed checks — ${f.tunnelVision.guidance}`] : []),
    ...(f.architecture?.warnings ?? []).map(w => `WARNING: ${w}`),
    formatHints([...f.hints, ...f.ideationHints]).trimStart(),
    `Next: ${f.next}`,
  ].filter(Boolean).join('\n');
}

export function status(root, slug) {
  const files = new Set();
  if (!slug) {
    if (!fs.existsSync(safePath(root, '.agent-workflow/config.json'))) return 'Not initialized. Run init --tool generic.';
    const dir = safePath(root, '.agent-workflow/changes');
    if (!fs.existsSync(dir)) return 'No changes yet. Start with new <name> --route fix --title "Desired outcome".';
    const snapshot = new Map();
    const fp = fingerprint(root, files, snapshot);
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && validSlug(entry.name))
      .map(entry => {
        try { return statusEntry(root, entry.name, fp, files, snapshot); }
        catch (e) { return `${entry.name}: invalid state (${e.message})`; }
      });
    return entries.join('\n\n') || 'No changes yet.';
  }
  const snapshot = new Map();
  return statusEntry(root, slug, fingerprint(root, files, snapshot), files, snapshot);
}

function statusRecord(ctx, fp, files, snapshot) {
  const f = statusFlags(ctx, fp, files, snapshot);
  return {
    requirements: f.report.items, pendingIds: f.pendingIds, specError: f.report.error ?? null, clarityHints: f.hints,
    ideationHints: f.ideationHints, notes: f.notes, tunnelVision: f.tunnelVision,
    depth: ctx.state.depth ?? 'brief', documents: documents(ctx.state), documentError: f.documentError,
    scopeError: f.scopeError, scopePatterns: f.validApproval ? ctx.state.approval?.scope ?? [] : [],
    architectureError: f.architectureError, architectureWarnings: f.architecture?.warnings ?? [],
    architectureNote: f.validReview ? ctx.state.review.architectureNote ?? null : null,
    slug: ctx.state.slug, route: ctx.state.route, title: ctx.state.title, abandoned: f.abandoned,
    approval: { current: f.validApproval, by: ctx.state.approval?.by ?? null, at: ctx.state.approval?.at ?? null },
    check: { current: f.validCheck, status: ctx.state.check?.status ?? 'none', exitCode: ctx.state.check?.exitCode ?? null, run: ctx.state.check?.run ?? null },
    review: { current: f.validReview, by: ctx.state.review?.by ?? null, self: Boolean(ctx.state.review?.self), note: ctx.state.review?.note ?? null },
    completion: { current: f.complete, at: ctx.state.completion?.at ?? null }, next: f.next,
  };
}

export function statusJson(root, slug) {
  const files = new Set();
  if (!slug) {
    if (!fs.existsSync(safePath(root, '.agent-workflow/config.json'))) return { initialized: false, changes: [] };
    const dir = safePath(root, '.agent-workflow/changes');
    if (!fs.existsSync(dir)) return { initialized: true, changes: [] };
    const snapshot = new Map();
    const fp = fingerprint(root, files, snapshot);
    const changes = fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && validSlug(entry.name))
      .map(entry => {
        try { return statusRecord(load(root, entry.name), fp, files, snapshot); }
        catch (e) { return { slug: entry.name, error: e.message }; }
      });
    return { initialized: true, changes };
  }
  const snapshot = new Map();
  return statusRecord(load(root, slug), fingerprint(root, files, snapshot), files, snapshot);
}

function gitCheckIgnore(root, relative) {
  const r = spawnSync('git', ['-C', root, 'check-ignore', '-q', relative], { stdio: 'ignore' });
  return r.status === 0;
}

export function doctor(root) {
  const initialized = fs.existsSync(safePath(root, '.agent-workflow/config.json'));
  const source = git(root, ['status', '--short']);
  let branch = 'unknown';
  try { branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() || 'unknown'; } catch {}
  const warnings = [];
  let active = 0;
  let abandoned = 0;
  let runtimeIgnored = true;
  let configIgnored = false;
  let lockExists = false;
  if (initialized) {
    runtimeIgnored = gitCheckIgnore(root, '.agent-workflow/changes/probe') && gitCheckIgnore(root, '.agent-workflow/lock');
    configIgnored = gitCheckIgnore(root, '.agent-workflow/config.json');
    if (!runtimeIgnored) warnings.push('Runtime changes/lock are NOT ignored. Run init --update or add .agent-workflow/.gitignore.');
    if (configIgnored) warnings.push('Config .agent-workflow/config.json is ignored; changes to it will not be fingerprinted. Keep it visible to Git.');
    try { lockExists = fs.existsSync(safePath(root, '.agent-workflow/lock')); }
    catch { warnings.push('Lock path is a symlink or unsafe; inspect it manually.'); }
    if (lockExists) warnings.push('A workflow lock exists. Confirm no command is running before removing it manually.');
    let dir = null;
    try { dir = safePath(root, '.agent-workflow/changes'); }
    catch { warnings.push('Changes path is a symlink or unsafe; inspect it manually.'); }
    if (dir && fs.existsSync(dir)) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && validSlug(e.name))) {
        try {
          const { state: st } = load(root, entry.name);
          if (st.abandoned) abandoned++; else active++;
          if (st.check?.status === 'running') warnings.push(`${entry.name}: check is running or interrupted. Inspect logs and processes before retrying.`);
        } catch (error) { warnings.push(`${entry.name}: ${error.message}`); }
      }
    }
  }
  const lines = [
    `Git root: ${root}`, `Branch: ${branch}`, `Node: ${process.version} (requires >=22.20.0)`,
    `Working tree: ${source.trim() ? 'has changes; preserve user work' : 'clean'}`,
    `Workflow: ${initialized ? 'initialized' : 'not initialized — run init'}`,
    `Lock: ${lockExists ? 'exists' : 'none'}`,
  ];
  if (initialized) {
    lines.push(`Runtime ignore: ${runtimeIgnored ? 'ok' : 'WARNING'}`, `Config visible: ${configIgnored ? 'NO' : 'yes'}`, `Changes: ${active} active, ${abandoned} abandoned`);
    lines.push(...warnings.map(w => `Warning: ${w}`));
  }
  lines.push('No sandbox, identity authentication, automatic delegation, publication or deployment.');
  return lines.join('\n');
}
