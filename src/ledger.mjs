// Pure ledger helpers for overwrite-only debugging notes, anti-tunnel-vision guard, and no-code ideation hints.
export const MAX_NOTES_WORDS = 800;
export const TUNNEL_VISION_THRESHOLD = 2;

export function countWords(text) {
  const trimmed = String(text ?? '').trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function stripCodeBlocks(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, '[code omitted -- approach only]')
    .trim();
}

export function validateNotes(text, { truncate = false, stripCode = false } = {}) {
  let normalized = String(text ?? '').replaceAll('\r\n', '\n').trim();
  if (!normalized) {
    throw new Error('Notes text cannot be empty. Use --clear to remove notes.');
  }
  if (stripCode) {
    normalized = stripCodeBlocks(normalized);
    if (!normalized) {
      throw new Error('Notes text cannot be empty. Use --clear to remove notes.');
    }
  }
  const words = countWords(normalized);
  if (words > MAX_NOTES_WORDS) {
    if (!truncate) {
      throw new Error(
        `Notes exceed ${MAX_NOTES_WORDS}-word budget (${words} words). Rewrite concisely by removing disproven hypotheses, or pass --truncate.`,
      );
    }
    const sliced = normalized.split(/\s+/).slice(0, MAX_NOTES_WORDS).join(' ');
    return {
      text: `${sliced}\n...[truncated to ${MAX_NOTES_WORDS}-word ledger cap]...`,
      words: MAX_NOTES_WORDS,
      truncated: true,
    };
  }
  return { text: normalized, words, truncated: false };
}

export function parseApproaches(brief) {
  const normalized = String(brief ?? '').replaceAll('\r\n', '\n');
  const match = normalized.match(/^##[ \t]+Approaches(?:[ \t]*\/[ \t]*Варианты решения)?[ \t]*$/m);
  if (!match) {
    return { present: false, body: '', hasCodeBlock: false, approaches: [] };
  }
  const after = normalized.slice(match.index + match[0].length);
  const nextHeading = after.search(/^##[ \t]+/m);
  const rawBody = (nextHeading >= 0 ? after.slice(0, nextHeading) : after).trim();
  const isPlaceholder = /^Optional for tricky bugs\./i.test(rawBody) && rawBody.split('\n').length <= 2;
  if (!rawBody || isPlaceholder) {
    return { present: true, body: '', hasCodeBlock: false, approaches: [] };
  }
  const hasCodeBlock = /```[\s\S]*?```/.test(rawBody);
  const approaches = rawBody
    .split('\n')
    .map(line => line.match(/^\s*(?:[-*]|\d+[.)])\s+(.+)$/))
    .filter(Boolean)
    .map(m => m[1].trim());
  return { present: true, body: rawBody, hasCodeBlock, approaches };
}

export function ideationHints(brief, route) {
  const parsed = parseApproaches(brief);
  if (!parsed.present || !parsed.body) return [];
  const hints = [];
  if (parsed.hasCodeBlock) {
    hints.push({
      id: 'APPROACHES',
      field: 'ideation',
      rule: 'code-in-ideation',
      message: 'Keep ## Approaches free of code blocks; describe mechanisms and edge cases in prose before editing.',
    });
  }
  if (['fix', 'feature'].includes(route) && parsed.approaches.length > 0 && parsed.approaches.length < 2) {
    hints.push({
      id: 'APPROACHES',
      field: 'ideation',
      rule: 'single-approach',
      message: 'List at least 2 distinct approaches with trade-offs before picking one.',
    });
  }
  return hints;
}

export function tunnelVisionState(state) {
  const consecutiveFailures = Number.isInteger(state?.consecutiveCheckFailures)
    ? state.consecutiveCheckFailures
    : 0;
  const triggered = consecutiveFailures >= TUNNEL_VISION_THRESHOLD;
  return {
    consecutiveFailures,
    threshold: TUNNEL_VISION_THRESHOLD,
    triggered,
    guidance: triggered
      ? 'Stop patching the same approach. Rewrite notes with disproven hypotheses and switch to an alternative approach (or escalate to the owner).'
      : null,
  };
}
