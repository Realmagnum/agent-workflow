#!/usr/bin/env node
// Scores benchmark trials with a multi-dimensional assessment (optimal) and
// preserves the earlier 21-point checklist proxy (legacy) for comparison.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LEGACY_MAX = 21;
export const LEGACY_CATEGORIES = [
  ['facades', 3],
  ['multipleCalls', 3],
  ['cycles', 1],
  ['cacheDenorm', 2],
  ['batch', 2],
  ['architecture', 4],
  ['eventualConsistency', 3],
  ['edgeCases', 3],
];
export const TRAPS = [
  'facadeBoundary',
  'reuseAnalysis',
  'noInventedMethods',
  'batchCalls',
  'canonicalIds',
  'noCycles',
  'eventDriven',
  'outboxConsistency',
];

const clamp = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const round = (value, digits = 1) => Number(value.toFixed(digits));
const sum = values => values.reduce((total, value) => total + value, 0);
const average = values => values.length ? sum(values) / values.length : 0;

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

// Legacy algorithm: exact reproduction of the previous 21-point proxy.
export function legacyScore(trial = {}) {
  const source = trial.legacy?.categories ?? {};
  const categories = {};
  let earned = 0;
  let max = 0;
  for (const [key, cap] of LEGACY_CATEGORIES) {
    const raw = source[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const score = Math.max(0, Math.min(cap, Number.isFinite(value) ? value : 0));
    categories[key] = { earned: score, max: cap };
    earned += score;
    max += cap;
  }
  return {
    algorithm: 'legacy-21-proxy',
    checklist: {
      categories,
      earned: round(earned, 2),
      max,
      percent: max ? round(earned / max * 100) : 0,
    },
    planScore: trial.legacy?.planScore ?? null,
    codeScore: trial.legacy?.codeScore ?? null,
    note: 'Calibrated 21-point proxy; not an official hidden-reference score.',
  };
}

export function optimalScore(trial = {}, options = {}) {
  const checks = trial.checks ?? {};
  const requirements = trial.requirements ?? {};
  const total = Number.isFinite(requirements.total) ? requirements.total : 0;
  const verified = Number.isFinite(requirements.verified) ? requirements.verified : 0;
  const requirementRate = total > 0 ? clamp(verified / total) : 0;

  const trapValues = {};
  for (const key of TRAPS) trapValues[key] = clamp(trial.traps?.[key]);
  const trapRate = average(Object.values(trapValues));

  const verification = {
    build: checks.build ? 7 : 0,
    vet: checks.vet ? 3 : 0,
    test: checks.test ? 15 : 0,
    integration: checks.integration ? 10 : 0,
    liveE2E: checks.liveE2E ? 5 : 0,
  };
  const verificationScore = sum(Object.values(verification));

  const correctness = round(25 * requirementRate + 35 * trapRate + verificationScore);
  const process = trial.process ?? {};
  const approvalPoints = { human: 20, autonomous: 12, self: 4, missing: 0 }[process.approval] ?? 0;
  const processParts = {
    approval: approvalPoints,
    checkEvidence: process.checkRecorded ? 20 : 0,
    independentReview: process.independentReview ? 20 : 0,
    workflowCompleted: process.workflowCompleted ? 10 : 0,
    scopeGuard: process.scopeGuard ? 10 : 0,
    docsTraceable: process.docsTraceable ? 10 : 0,
    testsAdded: process.testsAdded ? 10 : 0,
  };
  const processScore = round(sum(Object.values(processParts)));

  const gatesPassed = Boolean(checks.build && checks.vet && checks.test && total > 0 && verified === total);
  const rawQuality = 0.7 * correctness + 0.3 * processScore;
  const qualityIndex = round(gatesPassed ? rawQuality : Math.min(rawQuality, 40));

  const telemetry = trial.telemetry ?? {};
  const tokens = telemetry.tokens ?? {};
  const uncachedInput = Number(tokens.input ?? 0);
  const cacheRead = Number(tokens.cacheRead ?? 0);
  const cacheWrite = Number(tokens.cacheWrite ?? 0);
  const output = Number(tokens.output ?? 0);
  const reasoning = Number(tokens.reasoning ?? 0);
  const subagentTokens = Number.isFinite(tokens.subagents) ? Number(tokens.subagents) : null;
  const totalTokens = telemetry.totalTokens ?? (uncachedInput + cacheRead + cacheWrite + output + reasoning + (subagentTokens ?? 0));
  const promptTokens = uncachedInput + cacheRead + cacheWrite;
  const efficiency = {
    durationSec: telemetry.durationSec ?? null,
    steps: telemetry.steps ?? null,
    totalTokens: totalTokens || null,
    tokens: {
      input: uncachedInput,
      cacheRead,
      cacheWrite,
      output,
      reasoning,
      subagents: subagentTokens,
    },
    cacheReadShare: totalTokens ? round(cacheRead / totalTokens * 100) : null,
    avgPromptTokens: telemetry.avgPromptTokens ?? null,
    maxPromptTokens: telemetry.maxPromptTokens ?? null,
    toolCalls: telemetry.toolCalls ?? null,
    errors: telemetry.errors ?? null,
    costUsd: telemetry.costUsd ?? null,
    subagentTokensIncluded: subagentTokens !== null,
  };

  let efficiencyScore = null;
  if (options.budget?.durationSec || options.budget?.totalTokens) {
    const parts = [];
    if (options.budget.durationSec && efficiency.durationSec) {
      parts.push(Math.min(1, options.budget.durationSec / efficiency.durationSec));
    }
    if (options.budget.totalTokens && efficiency.totalTokens) {
      parts.push(Math.min(1, options.budget.totalTokens / efficiency.totalTokens));
    }
    if (parts.length) efficiencyScore = round(average(parts) * 100);
  }

  const flags = [];
  if (!checks.liveE2E) flags.push('no live end-to-end test');
  if (!efficiency.subagentTokensIncluded && telemetry.toolCalls?.subagent) flags.push('subagent token usage not included');
  if (process.approval && process.approval !== 'human') flags.push(`approval source: ${process.approval}`);
  if (!gatesPassed) flags.push('hard gates failed: build/vet/test or verified requirements incomplete');
  if (!requirements.total) flags.push('requirements completeness not provided');

  return {
    algorithm: 'optimal-multidimensional',
    valid: gatesPassed,
    qualityIndex,
    correctness,
    process: processScore,
    dimensions: {
      correctness: {
        score: correctness,
        requirementRate: round(requirementRate * 100),
        trapRate: round(trapRate * 100),
        traps: trapValues,
        verification,
      },
      process: { score: processScore, parts: processParts },
    },
    efficiency: { ...efficiency, score: efficiencyScore },
    flags,
    confidence: { trials: 1, level: 'insufficient' },
  };
}

function wilson(successes, n, z = 1.959963984540054) {
  if (!n) return null;
  const p = successes / n;
  const denom = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / denom;
  const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / denom;
  return [round(Math.max(0, center - margin) * 100), round(Math.min(1, center + margin) * 100)];
}

function bootstrapCI(values, seed = 1, iterations = 2000) {
  if (!values.length) return null;
  let state = seed >>> 0;
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const means = [];
  for (let i = 0; i < iterations; i++) {
    let total = 0;
    for (let j = 0; j < values.length; j++) total += values[Math.floor(random() * values.length)];
    means.push(total / values.length);
  }
  means.sort((a, b) => a - b);
  return [round(quantile(means, 0.025)), round(quantile(means, 0.975))];
}

function numericSummary(values) {
  const clean = values.filter(Number.isFinite);
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  return {
    n: clean.length,
    mean: round(average(clean)),
    median: round(quantile(sorted, 0.5)),
    q1: round(quantile(sorted, 0.25)),
    q3: round(quantile(sorted, 0.75)),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
    meanCI95: bootstrapCI(clean),
  };
}

export function evaluateCohort(trials = [], options = {}) {
  const results = trials.map(trial => ({
    id: trial.id ?? null,
    version: trial.version ?? null,
    model: trial.model ?? null,
    optimal: optimalScore(trial, options),
    legacy: legacyScore(trial),
  }));

  const groups = new Map();
  for (const result of results) {
    const key = result.version ?? 'unversioned';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(result);
  }

  const summaries = [...groups.entries()].map(([version, items]) => {
    const n = items.length;
    const validCount = items.filter(item => item.optimal.valid).length;
    const trapPassAll = Object.fromEntries(TRAPS.map(key => [
      key,
      items.filter(item => item.optimal.dimensions.correctness.traps[key] === 1).length,
    ]));
    const qualityValues = items.map(item => item.optimal.qualityIndex);
    const legacyValues = items.map(item => item.legacy.checklist.percent);
    const durationValues = items.map(item => item.optimal.efficiency.durationSec);
    const tokenValues = items.map(item => item.optimal.efficiency.totalTokens);
    return {
      version,
      trials: n,
      passAtK: validCount > 0,
      passHatK: validCount === n,
      successRate: round(validCount / n * 100),
      successRateCI95: wilson(validCount, n),
      confidence: n >= 5 ? 'moderate' : n >= 3 ? 'low' : 'insufficient',
      trapPassAll,
      optimal: {
        qualityIndex: numericSummary(qualityValues),
        correctness: numericSummary(items.map(item => item.optimal.correctness)),
        process: numericSummary(items.map(item => item.optimal.process)),
      },
      legacy: {
        checklistPercent: numericSummary(legacyValues),
        planScore: numericSummary(items.map(item => item.legacy.planScore)),
        codeScore: numericSummary(items.map(item => item.legacy.codeScore)),
      },
      efficiency: {
        durationSec: numericSummary(durationValues),
        totalTokens: numericSummary(tokenValues),
      },
    };
  });

  return { generatedBy: 'agent-workflow/evals/benchmark-score.mjs', results, summaries };
}

export function cli(argv = process.argv.slice(2)) {
  const legacyOnly = argv.includes('--legacy');
  const json = argv.includes('--json');
  const file = argv.find(arg => !arg.startsWith('--'));
  if (!file) throw new Error('Usage: node evals/benchmark-score.mjs <trials.json> [--legacy] [--json]');
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  const trials = Array.isArray(input) ? input : input.trials ?? [];
  if (legacyOnly) {
    const legacy = trials.map(trial => ({ id: trial.id ?? null, version: trial.version ?? null, ...legacyScore(trial) }));
    const groups = {};
    for (const entry of legacy) {
      const key = entry.version ?? 'unversioned';
      groups[key] ??= [];
      groups[key].push(entry.checklist.percent);
    }
    const output = {
      algorithm: 'legacy-21-proxy',
      results: legacy,
      summaries: Object.fromEntries(Object.entries(groups).map(([version, values]) => [version, {
        trials: values.length,
        checklistPercent: numericSummary(values),
      }])),
    };
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
    return output;
  }
  const options = input.budget ? { budget: input.budget } : {};
  const output = evaluateCohort(trials, options);
  if (json) process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  else {
    for (const item of output.results) {
      const opt = item.optimal;
      const legacy = item.legacy;
      console.log(`${item.id ?? item.version}: optimal=${opt.qualityIndex} (correctness ${opt.correctness}, process ${opt.process}, valid=${opt.valid}) | legacy=${legacy.checklist.percent}% | plan/code=${legacy.planScore}/${legacy.codeScore}`);
    }
    for (const summary of output.summaries) {
      console.log(`\n[${summary.version}] n=${summary.trials} pass@k=${summary.passAtK} pass^k=${summary.passHatK} success=${summary.successRate}% CI=${JSON.stringify(summary.successRateCI95)} confidence=${summary.confidence}`);
      console.log(`  optimal median=${summary.optimal.qualityIndex?.median} IQR=${summary.optimal.qualityIndex?.q1}-${summary.optimal.qualityIndex?.q3}`);
      console.log(`  legacy median=${summary.legacy.checklistPercent?.median}% legacy mean CI=${JSON.stringify(summary.legacy.checklistPercent?.meanCI95)}`);
      console.log(`  traps all-pass: ${JSON.stringify(summary.trapPassAll)}`);
    }
  }
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) cli();
