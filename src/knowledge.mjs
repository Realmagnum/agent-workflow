import { requirements } from './microspec.mjs';

export const depths = ['brief', 'spec', 'architecture'];

export function defaultDepth(route) {
  if (route === 'product' || route === 'cross-repo') return 'architecture';
  return route === 'feature' ? 'spec' : 'brief';
}

export function documents({ slug, depth }) {
  if (!depth || depth === 'brief') return {};
  const paths = { spec: `docs/specs/${slug}.md` };
  if (depth === 'architecture') {
    paths.c4 = `docs/architecture/${slug}.md`;
    paths.adr = `docs/adr/${slug}.md`;
  }
  return paths;
}

const fields = {
  c4: ['Context', 'Containers', 'Components'],
  adr: ['Context', 'Alternatives', 'Decision', 'Consequences'],
};
const legacySpecFields = ['Outcome', 'Scope'];
const currentSpecFields = ['Outcome', 'Scope', 'Owner Decisions', 'Scenarios and Failures'];

function fieldsFor(state, kind) {
  if (kind !== 'spec') return fields[kind];
  return state.version === 3 && state.specVersion >= 2 ? currentSpecFields : legacySpecFields;
}

const guides = {
  'Owner Decisions': `TODO: list decisions only the owner can make, or write "No owner decisions".
<!-- Fork format:
### F1: <question in plain words>
- Situation / Ситуация: <live example>
- Why the owner decides / Почему решает владелец: <money, data, access, irreversible or customer-facing effect>
- Options / Варианты: A) <what the person sees and what it costs>; B) <include the simplest or "without it" option>
- Recommendation / Рекомендация: <option and why>
-->`,
  'Scenarios and Failures': `TODO: list observable scenarios and failures, or write "Not applicable" for skipped items.
<!-- Check relevant items in docs/checklists.md: empty, loading and error states; cancellation; repeated submit and retries; concurrent actions; partial failure; recovery after interruption. For multi-component changes also check one state and command owner, batch versus per-item calls, reused computations, canonical IDs, contract parity with event round-trip tests, sync versus async ownership, dedup/outbox atomicity, runtime wiring and the named evidence level. -->`,
};

export function templates(state, brief) {
  const paths = documents(state);
  const specs = requirements(brief);
  const result = {};
  for (const [kind, file] of Object.entries(paths)) {
    const links = Object.entries(paths).filter(([key]) => key !== kind)
      .map(([key, target]) => `[${key}](../${target.slice(5)})`).join(' · ');
    const sections = fieldsFor(state, kind).map(field => `## ${field}\n${guides[field] ?? 'TODO'}`);
    if (kind === 'spec') {
      sections.push('## Micro-Spec\n' + specs.map(r => `- ${r.id}: ${r.behavior}`).join('\n'));
      sections.push('## Trace\n' + specs.map(r => `- ${r.id} | TODO | TODO`).join('\n'));
    }
    result[file] = [`# ${kind.toUpperCase()}: ${state.slug}`, links, ...sections].filter(Boolean).join('\n\n') + '\n';
  }
  return result;
}

function section(text, field, file) {
  const parts = text.split(new RegExp(`^## ${field}[ \\t]*$`, 'm'));
  const body = parts[1]?.split(/^#{1,2}\s/m, 1)[0].trim();
  if (parts.length !== 2 || !body || /^(TODO|TBD|-)$/i.test(body) || /^\s*(?:TODO|TBD)\b/im.test(body)) throw new Error(`Fill ## ${field} in ${file}.`);
  return body;
}

const label = pair => new RegExp(`^-\\s*(?:${pair})(?:\\s*\\/\\s*(?:${pair}))?\\s*[:：]\\s*\\S`, 'im');
const forkLabels = [
  label('Situation|Ситуация'),
  label('Why the owner decides|Почему решает владелец'),
  label('Options|Варианты'),
  label('Recommendation|Рекомендация'),
];

function verifyDecisions(text, file) {
  const visible = text.replace(/<!--[\s\S]*?-->/g, '').trim();
  const parts = visible.split(/^###\s+(F\d+)\b[^\n]*$/m);
  const ids = new Set();
  for (let i = 1; i < parts.length; i += 2) {
    const id = parts[i];
    if (ids.has(id)) throw new Error(`Duplicate decision ${id} in ${file}.`);
    ids.add(id);
    const block = parts[i + 1].split(/^###\s/m, 1)[0];
    if (!forkLabels.every(label => label.test(block))) {
      throw new Error(`Fill Situation, Why the owner decides, Options and Recommendation for ${id} in ${file}.`);
    }
  }
  if (!ids.size && !/(?:No owner decisions|Нет решений владельца)/i.test(visible)) {
    throw new Error(`List decisions as ### F1 blocks or write "No owner decisions" in ${file}.`);
  }
}

// Textual checks only. The reviewer evaluates the design and actual test coverage.
export function verifyDocuments(ctx, files, read, results = []) {
  const paths = documents(ctx.state);
  if (!paths.spec) return;
  const specs = requirements(ctx.brief);
  for (const [kind, file] of Object.entries(paths)) {
    if (!files.has(file)) throw new Error(`Missing or ignored ${file}. Run docs ${ctx.state.slug} and check Git visibility.`);
    const text = read(file).replaceAll('\r\n', '\n');
    for (const field of fieldsFor(ctx.state, kind)) section(text, field, file);
    for (const target of Object.values(paths)) {
      if (target !== file && !text.includes(`](../${target.slice(5)})`)) throw new Error(`Restore the link from ${file} to ${target}.`);
    }
    if (kind !== 'spec') continue;
    const saved = new Map(requirements(text).map(r => [r.id, r.behavior]));
    if (saved.size !== specs.length || specs.some(r => saved.get(r.id) !== r.behavior)) {
      throw new Error(`Align ## Micro-Spec in ${file} with the approved brief.`);
    }
    if (fieldsFor(ctx.state, 'spec').includes('Owner Decisions')) verifyDecisions(section(text, 'Owner Decisions', file), file);
    const seen = new Set();
    for (const line of section(text, 'Trace', file).split('\n').filter(s => s.trim())) {
      const [label, code, test, ...extra] = line.split('|').map(s => s.trim());
      const id = /^- (MS-\d{3})$/.exec(label)?.[1];
      if (!saved.has(id) || seen.has(id) || extra.length) throw new Error(`Use one trace per ID in ${file}: - MS-001 | code | test`);
      seen.add(id);
      if (![code, test].every(p => p && p !== 'TODO' && files.has(p))) throw new Error(`Set Git-visible code and test paths for ${id} in ${file}.`);
      const row = results.find(r => r.id === id);
      if (row && ((row.code !== '-' && row.code !== code) || (row.test !== '-' && row.test !== test))) {
        throw new Error(`${id}: review paths disagree with ${file}.`);
      }
    }
    if (seen.size !== specs.length) throw new Error(`Missing trace in ${file}.`);
  }
}
