# Changelog

## [Unreleased]

- Added `agent-workflow notes <slug>` overwrite-only debugging ledger (`<= 800` words, `--file`, `--clear`, `--truncate`, `--strip-code`, `--json`), anti-tunnel-vision guard (`tunnelVision` after 2 consecutive failed `check` runs), and no-code `## Approaches` ideation hints (`ideationHints`) in `src/ledger.mjs`.

## 0.8.3

Clarifies ownership, contract parity and evidence for cross-component changes. Only the state owner validates commands, changes counters and status and publishes its events; other components keep idempotent projections, and public commands enter through the project entry boundary addressed to the owner. For each new or changed field or event, the brief or spec lists the write path, read/response path, events, seed/fixture data and old-client behavior, and inter-service events require a producer-JSON-to-consumer-parser serialization round-trip test. Review names the reached evidence level from the ladder (unit with fakes, handler with real repository/outbox, full in-process flow with real serializers, live broker or external system end-to-end); cross-component behavior below the full in-process flow is `partial`, and live end-to-end is required only when that system is already available. Choose the depth after a short reconnaissance of contracts and dependencies and before `new`; if deeper scope appears before approval, abandon the old change and create one with the proper depth. `init --update` recognizes unmodified 0.8.2 skills.

## 0.8.2

Clarifies two recurring failure modes in the interaction pass. Immutable analysis or lookup results must be stored with their source inputs in the owning state and reused on retries, redeliveries and follow-up attempts instead of calling the expensive dependency again. A canonical ID that already exists in the owning model, DTO or neighbour proto must be copied into the new model and contract; do not resolve display names at runtime or patch another service's lookup to accept names. Reviewers check both paths explicitly.

Adds `evals/benchmark-score.mjs` for repeated benchmark trials: a multi-dimensional optimal assessment (correctness, process, separate efficiency/telemetry, reliability across trials with pass@k/pass^k and confidence intervals) while preserving the previous 21-point proxy checklist via `--legacy` for backward-compatible comparison.

## 0.8.1

Makes the interaction pass explicit before coding. The skill now asks for the public entry boundary, state owner and event publisher, canonical identifier source, batch/reuse opportunities and wiring evidence in the brief; the reviewer must verify the same points. The checklist clarifies that state owners write their own outbox events, a notification or consumer service is not a substitute for the public gateway, and canonical IDs from neighbouring models should be persisted instead of adapting downstream lookups to display names.

## 0.8.0

A short, stack-agnostic interaction pass for multi-component changes. The skill and checklists now cover commands versus events, batch calls versus loops, reuse of immutable work, canonical IDs versus display names, outbox/dedup atomicity, runtime wiring and cross-layer evidence. The spec template references these checks. `context` indexes nested `AGENTS.md` instructions without reading document bodies. Unattended runs have an explicit approval policy: never sign as a person; stop or record an honest autonomous source when the user explicitly requested unattended implementation. `init --update` recognizes unmodified 0.7.0 skills.
=======
## [Unreleased]

- Added `agent-workflow notes <slug>` overwrite-only debugging ledger (`<= 800` words, `--file`, `--clear`, `--truncate`, `--strip-code`, `--json`), anti-tunnel-vision guard (`tunnelVision` after 2 consecutive failed `check` runs), and no-code `## Approaches` ideation hints (`ideationHints`) in `src/ledger.mjs`.
## 0.7.0

Skill visibility and stronger guardrails. The canonical skill now lives at `skills/agent-workflow/SKILL.md`; `init --tool generic` installs it to `.agents/skills/agent-workflow/SKILL.md` like Codex, and `--update` recognizes unmodified 0.6.0 skills. Spec documents gain `## Owner Decisions` (fork format: situation, why the owner decides, options, recommendation) and `## Scenarios and Failures` with a scenario checklist; the skill adds a fresh-agent spec review step. Optional `## Allowed Files` in the brief records an approved baseline snapshot and blocks edits outside the listed paths/globs after approval. Added the deterministic guardrail eval suite (`npm run evals`, seven scenarios), a CI contract template, and README sections separating skill guidance from CLI enforcement. New v3 tasks store `specVersion: 2` and require the new spec sections; existing v1–v3 changes keep their previous document requirements and fingerprint framing.

Includes post-0.6.0 fixes from `main`: `init --update` preserves file mode; the CLI accepts `--option=value` and values starting with `-`; `validate` ignores an empty entry from `git ls-files`.

## 0.6.0

Optional JSON architecture contracts, dependency diagrams, literal rules and expiring exceptions. `validate --staged` and an opt-in pre-commit hook check the Git index. Contract-aware v3 reviews require a separate architecture note.

## 0.5.0

`context` discovers documentation without reading its contents. New v3 tasks choose `brief`, `spec` or `architecture` by route or `--depth`. `docs` creates missing Git-visible Micro-Spec, C4 and ADR templates after approval. Checks validate the document set before execution. Review and finish reconcile trace paths and evidence. Existing v1/v2 tasks retain their previous rules. Refresh the installed skill with `init --update --tool <tool>`.

## 0.4.0

The skill distinguishes questions from changes, checks assumptions and permissions, and accounts for blocked work. `status --json` adds `pendingIds`. The next step distinguishes interrupted, failed and stale checks from incomplete reviews.

The generated skill now guides clear writing from the brief through handoff, checks and reporting. `status`, `approve` and `review` offer advisory wording hints. `status --json` includes `clarityHints`. Refresh an unmodified 0.3.0 skill with `init --update --tool <tool>`. Existing approvals and workflow rules are unchanged.

## 0.3.0

New changes use Micro-Spec in the approved brief. Review records per-ID outcomes, implementation and test paths, observations and the check record hash. `status` and `status --json` report gaps. `finish` requires all outcomes verified. Existing v1 changes keep the previous workflow. Refresh generated skills with `init --update --tool <tool>`.

## 0.2.0

Upgrade: rerun `check` and `review` because each file now has its own digest. `init --update` preserves manual edits. Lost lock ownership prevents final state writes. Windows root detection preserves short path aliases.

Fixes from the 2026-12-14 review: explicit `--self` review without impersonating an independent reviewer; submodule gitlink fingerprints; resilient `status`/`status --json`; lock ownership tokens and clearer recovery; execution environment and raw-byte logs; configurable `--timeout` and best-effort POSIX process-group cleanup; automatic `.agent-workflow/.gitignore`; `init --update`; optional auto-generated slug, `abandon`, and `status --json`; safer title validation; stronger `doctor`; root detection via `git rev-parse --show-prefix`; pinned CI actions with timeout; updated docs (OpenSpec 2.4.1, Windows CI). Final pass: `doctor` warns when config.json is ignored; the lock handle is closed before running commands so Windows cleanup is not blocked.

## 0.1.0

First pilot release: five short task routes; safe skill initialization for OpenCode, Claude Code and Codex; brief-bound approval; explicit command checks with local logs and source fingerprints; review attestations; stale-evidence rejection; local completion; RU/EN guides. No runtime dependencies, automated deployment or sandbox claims.
