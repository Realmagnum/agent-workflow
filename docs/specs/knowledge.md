# Документы проекта

[C4](../architecture/knowledge.md) · [ADR](../adr/knowledge.md)

## Outcome
Новый исполнитель находит требования и причины решений в клоне без истории диалога.

## Scope
Локальный Git-проект. Команды `context`, `new`, `docs`, `check`, `review`, `status` и `finish`.

## Micro-Spec
- MS-001: В чистом клоне context knowledge показывает связанные документы без init.
- MS-002: Маршрут feature по умолчанию требует только постоянную спецификацию.
- MS-003: Для architecture отсутствие раздела Decision блокирует check.
- MS-004: При расхождении путей Trace с результатом reviewer команда review отклоняет запись.
- MS-005: Изменение C4 после finish делает завершение неактуальным.

## Trace
- MS-001 | src/workflow.mjs | test/knowledge.test.mjs
- MS-002 | src/knowledge.mjs | test/knowledge.test.mjs
- MS-003 | src/knowledge.mjs | test/knowledge.test.mjs
- MS-004 | src/knowledge.mjs | test/knowledge.test.mjs
- MS-005 | src/workflow.mjs | test/knowledge.test.mjs
