# Changelog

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
