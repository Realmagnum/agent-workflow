# Empty search should show all items

Route: fix

## Outcome / Результат
When a user clears the search field, show the original list rather than an empty screen.

## Scope / Границы
Change only search filtering and its regression tests. No redesign, dependencies, storage migration or server deployment.

## Micro-Spec
- MS-001: Empty and whitespace-only queries show all items.
- MS-002: A matching query shows only matching items.
- MS-003: A query without matches shows the existing empty-state message.
- MS-004: Clearing the field while a request is pending cannot display a late result for the old query.

## Checks / Проверки
Run the project's search regression test and existing test suite. Record the exact commands after inspecting package.json or equivalent; do not copy a nonexistent command from an example. Confirm a nonzero test count. Review the UI manually if the project has one.

## States and recovery / Состояния и восстановление
idle → querying → results / empty / error; clear returns to unfiltered results. Ignore results for an outdated request. Preserve existing user edits. If interrupted, inspect diff and rerun checks; do not restart external operations blindly.

## Risks / Риски
Potential stale asynchronous responses. No production changes or real user data needed. Revert the small patch if the behavior regresses.
