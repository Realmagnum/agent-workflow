# agent-workflow

A small local CLI for working with coding agents: **describe → approve → implement → check → independently review → finish**.

[Русский](../README.md) · [Workflows (RU)](workflows.md) · [Safety (RU)](safety.md) · [Research (RU)](research.md)

Inspired by [sortedmap/decomposition-pattern](https://github.com/sortedmap/decomposition-pattern), not a full fork. No mandatory microservices, application stack, or long product pipeline.

## Skill and CLI: two roles

- **Skill** — [skills/agent-workflow/SKILL.md](../skills/agent-workflow/SKILL.md) in the Agent Skills format. It tells the agent when to stop and ask, how to write the brief, which documents to fill, when to call a fresh reviewer and how to handle failures. `init` installs it into the chosen tool's skills directory; you can also copy it manually into your agent's skills folder.
- **CLI** — guardrails and evidence: approval is bound to the brief version, `check` records the command and logs, `review` and `finish` verify freshness, the architecture contract and optional `## Allowed Files` limit changes. The agent runs commands at checkpoints; the program prevents silently skipping a step.

A skill alone is guidance the model may ignore; a CLI alone gives bare commands without the order. This project uses both layers.

## How the agent decides

For questions, the skill directs the agent to investigate read-only and answer. For explicit changes, verify the cause and cover every requested outcome in the brief. Reuse current approval. Proceed with cheap reversible steps in scope. Check permission for the specific target before costly or external actions. Stop critical or irreversible steps and suggest a safe preview. Continue independent work.

`status --json` lists requirement IDs without current verification in `pendingIds`. Follow `next` for recovery, review and completion. An empty list alone cannot establish completion. The agent interprets intent and risk. The CLI checks recorded workflow state. Keep personal settings outside the shared skill.

## Project knowledge

Run `context --json` before initialization to list entry points, including nested `AGENTS.md` instructions, and Markdown paths without reading bodies. Use `context knowledge` in this repository for a [worked example](specs/knowledge.md). Read only relevant C4 boundaries, decisions, requirements and tests.

`fix` and `infra` use `brief` by default. `feature` uses `spec`. `product` and `cross-repo` use `architecture`. Override with `new --depth` when the impact differs. Choose the depth after a short reconnaissance of contracts and dependencies and before `new`; if deeper scope appears before approval, abandon the old change and create one with the proper depth. Existing v1/v2 tasks retain their previous rules.

For `spec` or `architecture`, inspect `docs <slug> --dry-run` after approval. Run `docs <slug>` to create missing files. This copies approved Micro-Spec lines into Git-visible documents. Check for sensitive content first. Existing files are preserved. Fill Outcome and Scope. In `## Owner Decisions`, describe each owner decision as a fork `### F1` with `Situation`, `Why the owner decides`, `Options` and `Recommendation`, or write `No owner decisions`. Fill `## Scenarios and Failures` using the scenario checklists in [checklists.md](checklists.md). For architecture, complete the linked C4 and ADR sections. Before `check`, replace each Trace row with `- MS-001 | src/search.js | test/search.js` using actual paths. Match the review paths. Inspect `documentError` in `status --json`. Recheck after edits. Reviewers assess design consistency. Include these files with the code in Git; the CLI does not stage or commit them.

For `spec` and `architecture`, before approval ask a fresh agent with no conversation history to read only the brief and project notes. After filling the documents, give a fresh agent only the spec, C4, ADR and referenced code to find gaps before dependent implementation. For multi-component changes, the [checklists](checklists.md) add a general pass over the single state and command owner, commands and events, batch versus N+1 calls, reuse of computations, canonical IDs, contract parity with event round-trip tests, outbox/dedup, runtime wiring and the evidence level. This review is guided by the skill; the CLI cannot assess its quality.

Add an optional `## Allowed Files` section to the brief to restrict edits after approval: one project-relative path or glob per line as a `- ` bullet (`*`, `**`, `?`). Editing, creating or deleting files outside the list makes `check` fail with `Outside approved scope`. Generated workflow documents for the current slug are allowed automatically. Changing the list requires editing the brief and approving again; without the section the guard is disabled.

## Optional architecture contract

Adapt [contract.json](architecture/contract.json) to your project. `validate` checks regular files, declared dependencies, cycles and exact required or forbidden strings. `validate --render` prints Markdown with a Mermaid diagram. `validate --staged` reads the index only. The optional [pre-commit hook](../hooks/pre-commit) requires `agent-workflow` on PATH. Install it manually only when the target has a contract and no conflicting hooks. It does not run tests or check workflow completion.

With a contract, v3 changes require `--architecture-note` on review. Describe affected callers, risk and evidence. The graph and string checks cannot infer actual calls or correctness. Each exception names a failing rule, a reason and an expiry date (`YYYY-MM-DD`, invalid from midnight UTC on that date). Unknown, unused and expired exceptions fail validation. Projects without contracts keep their previous workflow. A CI example is [templates/github-actions-validate.yml](../templates/github-actions-validate.yml); replace the `ref` placeholder with a reviewed commit SHA.

## Requirements and quick start

Use **Node.js >=22.20** and Git. The CLI has no runtime dependencies: **no npm install is needed**. Run it **at the target Git repository root** (not a subdirectory), even when the CLI source lives elsewhere. Replace `/path/to/agent-workflow` with its actual location.

```sh
cd /path/to/your-git-project
node /path/to/agent-workflow/bin/agent-workflow.mjs doctor
node /path/to/agent-workflow/bin/agent-workflow.mjs init --tool opencode --dry-run
node /path/to/agent-workflow/bin/agent-workflow.mjs init --tool opencode
node /path/to/agent-workflow/bin/agent-workflow.mjs new fix-empty-input --route fix --title "Handle empty input"
```

Edit `.agent-workflow/changes/fix-empty-input/brief.md` **before approval**. Include the expected behavior, scope, risks, acceptance criteria, and the project's actual verification command.

Replace the placeholder with one observable behavior per line, using unique IDs MS-001 through MS-999. Spec Kit and OpenSpec are optional sources; copy the agreed behavior into the brief. See the [multi-requirement example](../examples/brief.md).

```md
## Micro-Spec
- MS-001: Clearing the search field restores all rows.
```

Run `status fix-empty-input` before requesting approval. Replace vague claims such as “Search works properly” with a condition and an observable result. Preserve exact labels, units and paths. Put warnings before risky steps. Give one action per step. Ask about missing facts instead of guessing.

After review, compare each observation with the expected result and the logs. `status --json` exposes `clarityHints` for requirements and current observations. These optional Russian and English wording checks never rewrite text or block completion. They cannot certify accuracy or ASD-STE100 compliance.

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs approve fix-empty-input --by "Alice"
```

Implement the approved scope. Then run a real project check; this example assumes the named test exists:

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs check fix-empty-input -- node --test test/empty-input.test.mjs
```

An independent reviewer reads the brief, diff, and logs before recording an attestation:

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs review fix-empty-input --by "Bob" --note "Reviewed filter reset" --result "MS-001 verified | src/search.js | test/empty-input.test.mjs | Clearing restored all 12 rows"
node /path/to/agent-workflow/bin/agent-workflow.mjs finish fix-empty-input
node /path/to/agent-workflow/bin/agent-workflow.mjs status fix-empty-input
```

Repeat `--result` once per ID with real project-relative paths (use `/`) and observations. Use `verified` only when confirmed, `partial` for gaps, `failed` for incorrect behavior. For the latter two, use `-` for missing files. Only all-verified reports can finish. The CLI checks file membership in the fingerprint; the reviewer judges actual coverage. For self-review use your own name and add `--self` to the same command with results.

Upgrade the generated skill with `init --update --tool opencode` (substitute your tool). Pre-0.3.0 changes keep their original workflow without `--result`.

## Command reference

Relative paths below are relative to the CLI source; use an absolute CLI path when working in another repository.

```text
node bin/agent-workflow.mjs init [--tool opencode|claude|codex|generic] [--dry-run] [--update]
node bin/agent-workflow.mjs context [slug] [--json]
node bin/agent-workflow.mjs validate [--staged] [--json|--render]
node bin/agent-workflow.mjs new [slug] --route fix|feature|product|cross-repo|infra --title "..." [--depth brief|spec|architecture]
node bin/agent-workflow.mjs docs <slug> [--dry-run]
node bin/agent-workflow.mjs approve <slug> --by "name"
node bin/agent-workflow.mjs check <slug> [--timeout seconds] -- <program> [args]
node bin/agent-workflow.mjs review <slug> --by "name" --note "..." [--self] [--architecture-note "..."] --result "MS-001 verified | code | test | observation" ...
node bin/agent-workflow.mjs abandon <slug> --reason "..."
node bin/agent-workflow.mjs finish <slug>
node bin/agent-workflow.mjs status [slug] [--json]
node bin/agent-workflow.mjs doctor
```

`slug` is optional for `new`: a safe one is generated from the title. `abandon` keeps history and marks a change as dropped. `status --json` provides machine-readable state.

`init` writes `.agent-workflow/config.json`, `.agent-workflow/.gitignore` (`/changes/` and `/lock`; config stays visible), and a self-contained skill:

| Tool | Skill path |
| --- | --- |
| `opencode` | `.opencode/skills/agent-workflow/SKILL.md` |
| `claude` | `.claude/skills/agent-workflow/SKILL.md` |
| `codex` | `.agents/skills/agent-workflow/SKILL.md` |
| `generic` | `.agents/skills/agent-workflow/SKILL.md` |

Dry-run writes nothing. Conflicting files are never overwritten and existing directories are never deleted. `--update` explicitly refreshes generated config/skill and can switch `--tool`; old skills are kept for manual cleanup. Identical existing init files are left alone; `generic` is the default tool. The generated skill is self-contained. `new` creates `brief.md` and `state.json` in `.agent-workflow/changes/<slug>/`. Check output is stored as `runs/<id>/stdout.log` and `stderr.log` (raw bytes, including binary output). Each run also retains `start.json` for interruption recovery and an immutable final `result.json` (metadata version 1) containing command, timeout, environment (Node/Git/platform/cwd), exit, before/after fingerprints, and stdout/stderr hashes. Review/finish/status verify result/log existence and integrity. Events and current state live in atomically replaced `state.json`, not a separate event journal. State-changing commands use one `.agent-workflow/lock` writer lock with ownership-token checks.

`init` creates a nested `.agent-workflow/.gitignore`; it does not modify the root `.gitignore`. Logs may contain sensitive data: do not commit them. Ignore rules do not untrack files already in Git.

## Evidence, not guarantees

- Approval binds the brief's content hash. Editing the brief requires renewed approval.
- Checks execute an explicit program and argument list, **without a shell**, recording stdout, stderr, exit status, and Git-workspace content fingerprints before and after execution. A changed workspace invalidates the run even with exit 0.
- Review binds the current fingerprint. Source changes require new check/review evidence. The entire `.agent-workflow/changes/` directory and lock are excluded; the brief is bound separately. Tracked and nonignored untracked files are included; ignored untracked dependencies/artifacts are outside the fingerprint. Submodules are represented by their pinned gitlink commit in the index, not by nested worktree files. Config is included when tracked or nonignored.
- `finish` requires current approval, a current passed check, and current review. It does not commit, push, publish, or deploy. For **`infra`, finish records local preparation only** and states: `Preparation completed locally. Applying infrastructure changes is NOT authorized.` Obtain separate operational authorization before applying anything.
- By default the reviewer name must differ from the approver name (trimmed, case-insensitive comparison). `--self` records an explicit self-review and marks independence as unverified. The CLI cannot authenticate identities or know the code author. A review name is an attestation, not proof of a distinct human. Independent review must be organized by the team.
- Exit 0 can mean **zero tests**. There is no automatic test-count detection. Use runner options that fail on empty selection and inspect the report; do not enable options such as `--passWithNoTests` for a mandatory gate.
After upgrading to 0.2.0, rerun `check` and `review`: each file now has its own digest. If lock ownership is lost, inspect processes and logs before retrying an interrupted check.

- Commands use `shell: false`, a default **120-second timeout** (configurable with `--timeout`, max 3600), and **8 MiB maxBuffer**; timeout/buffer errors do not pass. On POSIX the CLI attempts to kill the process group on timeout, but descendants may survive; on Windows only the direct child is guaranteed, so descendants may continue. Inspect processes and external effects before retrying. Commands are not sandboxed and inherit your user's privileges. No automatic delegation or deployment authorization is provided. CI checks Windows on Node 22 and 24; `npm.cmd` still cannot be executed directly with `shell: false` — use `node` with a runner's JS entry, or an explicitly chosen shell with understood risks.
- The fingerprint does not certify Git index/HEAD, environment, or dependencies. The CLI does not automatically match the executed check against acceptance commands in the brief. Owners/reviewers must inspect that themselves. This remains a **pilot**, not a proven quality-control system.

For parallel work, agree on contracts and file ownership first, use a separate Git worktree per worker, then rerun checks and review on the integrated result. Worktrees are not security sandboxes. Cross-repository coordination is manual, not an atomic transaction.

Optional **OpenSpec 2.4.1** must be installed separately at that pinned version following upstream instructions; it is neither a runtime dependency nor a bundled integration, and is not required for this workflow. Link relevant specs from the brief. Legacy opsx workflows require an upstream migration review rather than blindly copying old commands.

No development-speed or safety-performance claims are made. Measure results in your own environment.

## Project checks

```sh
npm run verify   # syntax check, contract validate, tests and scenario evals
npm run evals    # deterministic guardrail scenarios only
```

`evals/` simulates agent command sequences against the real CLI: honest cycle, skipped approval, partial evidence, fabricated paths, stale evidence after an edit, edits outside `## Allowed Files`, and contract drift. They test programmatic gates, not model behavior. See [evals/README.md](../evals/README.md).
