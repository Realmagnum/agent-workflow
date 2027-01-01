import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyScore, optimalScore, evaluateCohort } from '../evals/benchmark-score.mjs';

function trial(overrides = {}) {
  return {
    id: 'run-1',
    version: '0.8.2',
    checks: { build: true, vet: true, test: true, integration: true, liveE2E: false },
    requirements: { verified: 8, total: 8 },
    traps: Object.fromEntries([
      'facadeBoundary', 'reuseAnalysis', 'noInventedMethods', 'batchCalls',
      'canonicalIds', 'noCycles', 'eventDriven', 'outboxConsistency',
    ].map(key => [key, 1])),
    process: {
      approval: 'human', workflowCompleted: true, checkRecorded: true,
      independentReview: true, scopeGuard: true, docsTraceable: true, testsAdded: true,
    },
    legacy: {
      categories: {
        facades: 3, multipleCalls: 3, cycles: 1, cacheDenorm: 1, batch: 1,
        architecture: 3, eventualConsistency: 2.5, edgeCases: 3,
      },
      planScore: 7.5,
      codeScore: 7.5,
    },
    telemetry: { durationSec: 600, steps: 60, tokens: { input: 1000, cacheRead: 9000, output: 500, reasoning: 200 }, avgPromptTokens: 10000 },
    ...overrides,
  };
}

test('legacy score reproduces the 21-point proxy formula and clamps values', () => {
  const result = legacyScore(trial());
  assert.equal(result.algorithm, 'legacy-21-proxy');
  assert.equal(result.checklist.earned, 17.5);
  assert.equal(result.checklist.max, 21);
  assert.equal(result.checklist.percent, 83.3);
  assert.equal(result.planScore, 7.5);
  assert.equal(result.codeScore, 7.5);
  const clamped = legacyScore({ legacy: { categories: { facades: 99, batch: -3 } } });
  assert.equal(clamped.checklist.earned, 3);
  assert.equal(clamped.checklist.max, 21);
});

test('optimal score combines correctness, process and efficiency separately and caps failed gates', () => {
  const good = optimalScore(trial());
  assert.equal(good.valid, true);
  assert.equal(good.dimensions.correctness.score, 95);
  assert.equal(good.dimensions.process.score, 100);
  assert.equal(good.qualityIndex, 96.5);
  assert.equal(good.efficiency.totalTokens, 10700);
  assert.equal(good.efficiency.score, null);
  assert.equal(good.confidence.level, 'insufficient');

  const failed = optimalScore(trial({ checks: { build: false, vet: true, test: false, integration: false, liveE2E: false } }));
  assert.equal(failed.valid, false);
  assert.ok(failed.qualityIndex <= 40);
  assert.ok(failed.flags.some(flag => flag.includes('hard gates failed')));

  const autonomous = optimalScore(trial({ process: { ...trial().process, approval: 'autonomous', testsAdded: false } }));
  assert.equal(autonomous.dimensions.process.score, 82);
  assert.ok(autonomous.flags.includes('approval source: autonomous'));

  const budget = optimalScore(trial(), { budget: { durationSec: 300, totalTokens: 5350 } });
  assert.equal(budget.efficiency.score, 50);
});

test('cohort aggregation reports pass@k, pass^k, reliability and both algorithms', () => {
  const ok = trial({ id: 'a', legacy: { ...trial().legacy, codeScore: 8.0 } });
  const bad = trial({
    id: 'b',
    checks: { build: true, vet: true, test: false, integration: false, liveE2E: false },
    legacy: { ...trial().legacy, categories: { ...trial().legacy.categories, architecture: 2 } },
  });
  const report = evaluateCohort([ok, bad]);
  assert.equal(report.results.length, 2);
  assert.ok(report.results.every(item => item.optimal && item.legacy));
  const summary = report.summaries[0];
  assert.equal(summary.trials, 2);
  assert.equal(summary.passAtK, true);
  assert.equal(summary.passHatK, false);
  assert.equal(summary.successRate, 50);
  assert.equal(summary.confidence, 'insufficient');
  assert.equal(summary.legacy.checklistPercent.median, 80.9);
  assert.equal(summary.optimal.qualityIndex.median, 68.3);
});
