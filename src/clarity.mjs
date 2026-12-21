// Advisory patterns only. Never edit approved text or infer a verdict from wording.
const vague = /(?<![\p{L}\p{N}_])(?:как надо|как положено|корректно|нормально|при необходимости|достаточно быстро|работает хорошо|works? (?:well|fine|properly|correctly|as expected)|as needed|if necessary|fast enough|properly|correctly)(?![\p{L}\p{N}_])/iu;
const bare = /^(?:ok|okay|done|pass(?:ed)?|success|verified|works|all good|вс[её] ок|готово|работает|ок|успешно|проверено|пройдено|tbd|todo|[-?.]+)[.!]?$/iu;
const messages = {
  behavior: 'Name the condition and the observable result.',
  observation: 'State what happened or which evidence is missing.',
  long: 'Split the sentence. Keep conditions, units and exceptions.',
  sequence: 'Separate steps in Checks. Use one ID per independent result.',
};

export function clarityHints(items) {
  const hints = [];
  for (const item of items) {
    for (const field of ['behavior', 'observation']) {
      if (!item[field]) continue;
      const text = item[field].replace(/`[^`]+`/g, ' CODE ').replace(/\s+/g, ' ').trim();
      const add = rule => hints.push({ id: item.id, field, rule, message: messages[rule] });
      if (bare.test(text) || vague.test(text)) add(field);
      if (text.split(/[.!?]+(?:\s+|$)/u).some(s => s.trim().split(/\s+/).length > 25)) add('long');
      if (field === 'behavior' && /(?:^|\s)(?:затем|после этого|and then|next,)(?:\s|$)/iu.test(text)) add('sequence');
    }
  }
  return hints;
}

export function formatHints(hints) {
  return hints.map(h => `\nHint ${h.id} (${h.field}): ${h.message}`).join('');
}
