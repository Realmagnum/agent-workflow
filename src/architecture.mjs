import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export const contract = 'docs/architecture/contract.json';
const id = /^[a-z][a-z0-9-]{0,63}$/;
const text = s => typeof s === 'string' && s.trim() && !/[\x00-\x1f\x7f]/.test(s);
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
function fields(value, keys) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(value, k)),
  `Expected exactly: ${keys.join(', ')}.`);
}

// Both readers use the same schema and rules. No patterns or commands from the contract execute.
export function audit(read, today = new Date().toISOString().slice(0, 10)) {
  const raw = read(contract);
  let model;
  try { model = JSON.parse(raw); } catch { throw new Error(`Invalid JSON in ${contract}.`); }
  fields(model, ['version', 'components', 'rules', 'exceptions']);
  const { components, rules, exceptions } = model;
  requireThat(model.version === 1 && Array.isArray(components) && components.length && Array.isArray(rules) && Array.isArray(exceptions), 'Expected version 1, nonempty components, rules and exceptions arrays.');
  const nodes = new Map();
  for (const c of components) {
    fields(c, ['id', 'file', 'dependsOn']);
    requireThat(text(c.id) && id.test(c.id) && !nodes.has(c.id), 'Invalid or duplicate component ID.');
    requireThat(text(c.file) && !/[\\:]/.test(c.file) && !c.file.split('/').some(s => !s || s === '.' || s === '..' || /^\.git(?:$|[ .])|^\.agent-workflow$/i.test(s)) && c.file !== contract, `Unsafe component path: ${c.id}.`);
    requireThat(Array.isArray(c.dependsOn) && new Set(c.dependsOn).size === c.dependsOn.length, `Invalid dependencies: ${c.id}.`);
    nodes.set(c.id, c);
  }
  const done = new Set(), active = new Set();
  function visit(key) {
    requireThat(nodes.has(key), 'Unknown component dependency.');
    requireThat(!active.has(key), `Dependency cycle at ${key}.`);
    if (done.has(key)) return;
    active.add(key);
    for (const dep of nodes.get(key).dependsOn) visit(dep);
    active.delete(key);
    done.add(key);
  }
  for (const key of nodes.keys()) visit(key);
  const sources = new Map(components.map(c => [c.id, read(c.file)]));
  const deviations = new Map();
  const ids = new Set();
  for (const rule of rules) {
    fields(rule, ['id', 'component', 'kind', 'literal']);
    requireThat(text(rule.id) && id.test(rule.id) && !ids.has(rule.id), 'Invalid or duplicate rule ID.');
    ids.add(rule.id);
    requireThat(nodes.has(rule.component) && ['require', 'forbid'].includes(rule.kind) && text(rule.literal), `Invalid rule: ${rule.id}.`);
    if (sources.get(rule.component).includes(rule.literal) !== (rule.kind === 'require')) {
      deviations.set(rule.id, `${rule.id}: ${nodes.get(rule.component).file} (${rule.kind})`);
    }
  }
  const warnings = [];
  for (const e of exceptions) {
    fields(e, ['rule', 'reason', 'expires']);
    requireThat(text(e.reason) && deviations.has(e.rule), 'Exception needs a reason and one active, unique deviation. Remove obsolete exceptions.');
    requireThat(text(e.expires) && /^\d{4}-\d{2}-\d{2}$/.test(e.expires) && Number.isFinite(Date.parse(e.expires)) && new Date(e.expires).toISOString().startsWith(e.expires) && e.expires > today, `Invalid or expired exception: ${e.rule}.`);
    warnings.push(`${deviations.get(e.rule)} until ${e.expires} UTC: ${e.reason}`);
    deviations.delete(e.rule);
  }
  requireThat(!deviations.size, `Architecture drift: ${[...deviations.values()].join('; ')}`);
  return { components, rules: rules.length, warnings };
}

export function gitReader(root, staged, safePath) {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const entries = new Map();
  for (const line of git(['ls-files', '--stage', '-z']).split('\0').filter(Boolean)) {
    const tab = line.indexOf('\t');
    const [mode, oid, stage] = line.slice(0, tab).split(' ');
    const file = line.slice(tab + 1);
    if (stage === '0' && /^100(644|755)$/.test(mode)) entries.set(file, oid);
  }
  if (!staged) for (const file of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) entries.set(file, null);
  return file => {
    requireThat(entries.has(file), `Missing or excluded ${staged ? 'index' : 'workspace'} file: ${file}.`);
    if (staged) return git(['cat-file', 'blob', entries.get(file)]);
    return readRegular(safePath(root, file));
  };
}

export function readRegular(file) {
  requireThat(fs.lstatSync(file).isFile(), `Expected regular file: ${file}.`);
  return fs.readFileSync(file, 'utf8');
}

export function render(report) {
  const lines = ['# Architecture', '', '```mermaid', 'flowchart LR'];
  for (const c of report.components) {
    lines.push(`  n_${c.id}["${c.id}"]`);
    for (const dep of c.dependsOn) lines.push(`  n_${c.id} --> n_${dep}`);
  }
  return [...lines, '```', '', `Rules: ${report.rules}`, ...report.warnings.map(w => `WARNING: ${w}`)].join('\n');
}
