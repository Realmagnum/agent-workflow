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
  spec: ['Outcome', 'Scope'],
  c4: ['Context', 'Containers', 'Components'],
  adr: ['Context', 'Alternatives', 'Decision', 'Consequences'],
};

export function templates(state, brief) {
  const paths = documents(state);
  const specs = requirements(brief);
  const result = {};
  for (const [kind, file] of Object.entries(paths)) {
    const links = Object.entries(paths).filter(([key]) => key !== kind)
      .map(([key, target]) => `[${key}](../${target.slice(5)})`).join(' · ');
    const sections = fields[kind].map(field => `## ${field}\nTODO`);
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
  if (parts.length !== 2 || !body || /^(TODO|TBD|-)$/i.test(body)) throw new Error(`Fill ## ${field} in ${file}.`);
  return body;
}

// Textual checks only. The reviewer evaluates the design and actual test coverage.
export function verifyDocuments(ctx, files, read, results = []) {
  const paths = documents(ctx.state);
  if (!paths.spec) return;
  const specs = requirements(ctx.brief);
  for (const [kind, file] of Object.entries(paths)) {
    if (!files.has(file)) throw new Error(`Missing or ignored ${file}. Run docs ${ctx.state.slug} and check Git visibility.`);
    const text = read(file).replaceAll('\r\n', '\n');
    for (const field of fields[kind]) section(text, field, file);
    for (const target of Object.values(paths)) {
      if (target !== file && !text.includes(`](../${target.slice(5)})`)) throw new Error(`Restore the link from ${file} to ${target}.`);
    }
    if (kind !== 'spec') continue;
    const saved = new Map(requirements(text).map(r => [r.id, r.behavior]));
    if (saved.size !== specs.length || specs.some(r => saved.get(r.id) !== r.behavior)) {
      throw new Error(`Align ## Micro-Spec in ${file} with the approved brief.`);
    }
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
