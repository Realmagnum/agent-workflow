// Keep the contract in the approved brief. Never infer legacy mode from a missing section.
export function requirements(brief) {
  const sections = brief.split(/^##[ \t]+Micro-Spec[ \t]*\r?$/m);
  if (sections.length !== 2) throw new Error('Add exactly one ## Micro-Spec section to brief.md.');
  const lines = sections[1].split(/^#{1,2}[ \t]/m, 1)[0].split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) throw new Error('Add a requirement: - MS-001: observable behavior.');
  const ids = new Set();
  return lines.map(line => {
    const match = /^- (MS-\d{3}):\s+(.+)$/.exec(line);
    if (!match || match[1] === 'MS-000') throw new Error('Use one line per requirement: - MS-001: observable behavior.');
    const [, id, behavior] = match;
    if (ids.has(id)) throw new Error(`Duplicate requirement ${id}. Use a unique ID.`);
    ids.add(id);
    return { id, behavior };
  });
}

export function assess(specs, rows, files) {
  return validateResults(specs, rows.map(row => {
    const [header, code, test, observation, ...extra] = row.split('|').map(s => s.trim());
    const match = /^(MS-\d{3}) (verified|partial|failed)$/.exec(header);
    if (!match || !code || !test || !observation || extra.length || /[\r\n]/.test(row)) {
      throw new Error('Use --result "MS-001 verified | code path | test path | observation".');
    }
    return { id: match[1], outcome: match[2], code, test, observation };
  }), files);
}

export function validateResults(specs, rows, files) {
  if (!Array.isArray(rows)) throw new Error('Missing Micro-Spec results. Repeat review.');
  const results = new Map();
  for (const row of rows) {
    const { id, outcome, code, test, observation } = row ?? {};
    if (!['verified', 'partial', 'failed'].includes(outcome) || typeof observation !== 'string' || !observation.trim()) throw new Error('Invalid Micro-Spec result. Repeat review.');
    if (!specs.some(spec => spec.id === id)) throw new Error(`Unknown requirement ${id}. Check brief.md.`);
    if (results.has(id)) throw new Error(`Duplicate result for ${id}.`);
    for (const file of [code, test]) {
      if (file === '-' && outcome !== 'verified') continue;
      if (file === '-' || !files.has(file)) throw new Error(`${id}: ${file} must be a regular file in the workspace fingerprint. Use partial for missing evidence.`);
    }
    results.set(id, { id, outcome, code, test, observation });
  }
  return specs.map(({ id }) => {
    if (!results.has(id)) throw new Error(`Missing --result for ${id}. Use verified, partial or failed.`);
    return results.get(id);
  });
}
