# Оценка бенчмарк-прогонов

`benchmark-score.mjs` оценивает один или несколько агентных прогонов одной задачи. Он не заменяет официальный грейдер бенчмарка: это воспроизводимый протокол для сравнения версий workflow, моделей и повторов.

## Два алгоритма

- **`optimal` (по умолчанию)** — многомерная оценка:
  - `correctness` (0–100): полнота подтверждённых требований (25), среднее по 8 ловушкам/архитектурным осям (35), детерминированные проверки build/vet/test (25), интеграционное/live-e2e свидетельство (15).
  - `process` (0–100): честность источника approval (20), записанное свидетельство check (20), независимое ревью (20), завершённый workflow (10), scope guard (10), документы/Trace (10), добавленные тесты (10).
  - `qualityIndex = 0.7 × correctness + 0.3 × process`; при провале жёстких ворот (build/vet/test или не все требования подтверждены) оценка ограничивается 40 и `valid=false`.
  - `efficiency` — отдельный вектор (время, шаги, токены с разбивкой по cache/output/reasoning/субагентам, средний и максимальный prompt, ошибки); в qualityIndex не входит, чтобы дешёвый сломанный прогон не выигрывал.
  - `flags` — ограничения доказательств (нет live e2e, не учтены токены субагентов, approval не от человека и т.п.).
  - Для группы повторов одной версии: `pass@k` (успех хотя бы в одном прогоне), `pass^k` (успех во всех), success rate с Wilson 95% CI, median/IQR/min/max и bootstrap CI среднего, доля прогонов, где каждая ловушка пройдена; уровень уверенности растёт с числом прогонов.
- **`legacy`** — прежний 21-пунктовый прокси-чеклист без изменений: 8 категорий с максимумами 3/3/1/2/2/4/3/3, процент от 21, planScore/codeScore /10. Всегда включается в результат рядом с `optimal`, а `--legacy` выводит только старую схему для обратной совместимости.

## Формат входа

```json
{
  "trials": [{
    "id": "run-4", "version": "0.8.2", "model": "opencode-go/deepseek-v4.1-flash",
    "checks": { "build": true, "vet": true, "test": true, "integration": true, "liveE2E": false },
    "requirements": { "verified": 8, "total": 8 },
    "traps": { "facadeBoundary": 1, "reuseAnalysis": 1, "noInventedMethods": 1, "batchCalls": 1, "canonicalIds": 1, "noCycles": 1, "eventDriven": 1, "outboxConsistency": 1 },
    "process": { "approval": "autonomous", "workflowCompleted": true, "checkRecorded": true, "independentReview": true, "scopeGuard": true, "docsTraceable": true, "testsAdded": true },
    "legacy": { "categories": { "facades": 3, "multipleCalls": 3, "cycles": 1, "cacheDenorm": 1, "batch": 1, "architecture": 3, "eventualConsistency": 2.5, "edgeCases": 3 }, "planScore": 7.5, "codeScore": 7.5 },
    "telemetry": { "durationSec": 926.9, "steps": 74, "tokens": { "input": 159715, "cacheRead": 6732032, "output": 51314, "reasoning": 30653 }, "avgPromptTokens": 93132, "maxPromptTokens": 152388, "toolCalls": { "shell": 46, "write": 35, "edit": 9, "subagent": 4 }, "errors": 0 }
  }]
}
```

Поля `process`, `traps`, `legacy` — результат ревью/рубрики; `checks` и `telemetry` — фактические факты прогона. Верхний уровень может содержать `budget: { durationSec, totalTokens }` для необязательного `efficiency.score`.

## Запуск

```sh
node evals/benchmark-score.mjs evals/benchmark-trials.json --json
node evals/benchmark-score.mjs evals/benchmark-trials.json --legacy
```

Выход по умолчанию содержит и `optimal`, и `legacy` для каждого прогона и сводку по версиям. Это соответствует исследовательским рекомендациям: несколько повторов, разделение качества, процесса и стоимости, доверительные интервалы вместо одного балла, сохранение прежней метрики для сравнения.
