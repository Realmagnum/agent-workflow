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
Use a test list with known row IDs. Record the original IDs before filtering.

1. Enter a query that matches some rows. Compare the visible IDs with the matching IDs (MS-002).
2. Clear the search field. Compare all visible IDs with the original IDs (MS-001).
3. Enter only spaces. Expect the same original IDs (MS-001).
4. Enter a query with no matches. Check the empty-state message (MS-003).
5. Start a search with a delayed response.
6. Clear the search field before the response arrives.
7. Release the delayed response. Verify that the original IDs remain visible (MS-004).

Before approval, add the exact test command from the target project. After the run, check the test count and record actual results per ID.

## States and recovery / Состояния и восстановление
idle → querying → results / empty / error; clear returns to unfiltered results. Ignore results for an outdated request. Preserve existing user edits. If interrupted, inspect diff and rerun checks; do not restart external operations blindly.

## Risks / Риски
Potential stale asynchronous responses. No production changes or real user data needed. Revert the small patch if the behavior regresses.
