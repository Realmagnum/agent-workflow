# Источники и собственные решения

Срез: **27 ноября 2026**; версии OpenSpec перепроверены **16 декабря 2026**. Ниже первичные источники, прочитанные при подготовке проекта. Дата публикации — не дата появления всех описанных технологий. Новые возможности upstream не означают, что они реализованы в agent-workflow.

## Отправная точка

[sortedmap/decomposition-pattern](https://github.com/sortedmap/decomposition-pattern) — источник вдохновения: разделение ролей, явные артефакты и gates между фазами. Его README на дату среза описывает длинный продуктовый конвейер, микросервисы, настройку многих AI-сред и deploy.

**Наше решение:** отдельный маленький проект, короткие routes, один brief, локальные свидетельства и отсутствие автоматического deploy. Не копируем весь шаблон и не выдаём его функциональность за нашу. Изменения и производительность исходного проекта здесь не оцениваются.

## OpenSpec: что изменилось в ноябре

| Релиз (UTC) | Первичный источник | Что действительно добавлено/изменено |
| --- | --- | --- |
| 2.0.0 — 11.11.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.0.0) | Общие skills в `.agents/skills/`, отказ от старых opsx slash-команд в пользу skills; сами workflows не переизобретены |
| 2.1.0 — 17.11.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.1.0) | Global skills и выбор scope; npm-установка требует Node >=22.20.0 |
| 2.1.1 — 19.11.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.1.1) | Skills поставляются с CLI без Git/сети при их установке; более безопасный archive и дополнительные проверки validate |
| 2.2.0 — 24.11.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.2.0) | Skill router `/openspec` (в Codex `$openspec`) и reference-файлы рядом со skills |
| 2.3.0 — 02.12.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.3.0) | Lifecycle actions на контрольных точках workflow |
| 2.4.0/2.4.1 — 11–12.12.2026 | [Release notes](https://github.com/Fission-AI/OpenSpec/releases/tag/v2.4.0) | Presets, параллельные store-выгрузки; защита правок глобальных skills и `--force` для скриптов |

**Наш синтез:** OpenSpec полезен как необязательный слой больших требований; маленькому fix он не обязателен. Если нужен — отдельно установите **ровно 2.4.1** по upstream-инструкции и сохраните версию в проектных договорённостях. Он не runtime-зависимость agent-workflow. Его router не делегирует агентов от имени нашего CLI и не заменяет привязку approval/check/review к содержимому.

### Миграция старых opsx-проектов

Старый README decomposition-pattern нельзя использовать как актуальную инструкцию по OpenSpec 2.2. В 2.0 старое семейство opsx-команд удалено. Перед миграцией сохраните свои изменения skills, прочитайте [руководство 2.0](https://openspec.dev/docs/upgrade-to-2) и [руководство 2.1](https://openspec.dev/docs/upgrade-2-1), изучите предпросмотр upstream-обновления и выбор project/global scope. Эта страница намеренно не предлагает старых команд для исполнения.

У upstream собственная политика обновления файлов: она не тождественна нашему запрету перезаписи конфликтов в `init`. Не запускайте обновление автоматически из agent-workflow. Требования в существующих спецификациях можно связать с brief ссылками; важные критерии и версии нужно явно зафиксировать до approval.

## Память, проверки и управление исходниками

| Источник и дата | Что описывает источник | Наше практическое решение, не функция источника |
| --- | --- | --- |
| Anthropic — [The components of agent memory](https://www.anthropic.com/engineering/components-of-agent-memory), **06.11.2026** | Различие логов, заметок, представлений памяти и injected context; исправление и консолидация памяти по источникам | Держать brief небольшим; отличать наблюдение от гипотезы; сохранять проверяемые свидетельства. Автоматической памяти/dreaming у CLI нет |
| Anthropic — [Building strong safety evaluations](https://www.anthropic.com/engineering/building-strong-safety-evaluations), **13.11.2026** | Валидность измерения, независимая проверка grader, воспроизводимость и неопределённость результатов | Заранее записывать критерии, проверять саму команду, не приравнивать exit 0 к покрытию или безопасности |
| Anthropic — [Redesigning source control at Anthropic](https://www.anthropic.com/engineering/redesigning-source-control), **13.10.2026**, дополнено 15.10 | Scion — собственная централизованная система для необычно большого agent-scale monorepo | Для маленького проекта достаточно Git и отдельных worktrees; не переносим масштаб и архитектуру Scion |
| OpenAI — [Inside the Codex sandbox](https://openai.com/index/inside-the-codex-sandbox/), **18.11.2026** | Ограничения filesystem/network и их платформенное исполнение в Codex; sandbox как отдельный примитив | Чётко отделяем approval от прав ОС. Наш запуск без shell — **не sandbox**; ограничения окружения задаются отдельно |
| OpenAI — [Scaling Git at OpenAI](https://openai.com/index/scaling-git-at-openai/), **02.11.2026** | Pando — backend с сохранением Git-совместимости; параллелизм, immutable packs и моделирование инвариантов | Разделяем независимую работу, формулируем контракты, повторяем проверки после интеграции; Pando не требуется |

Scion и Pando — разные подходы, не две версии одного продукта. Их production-метрики, результаты memory/eval-экспериментов и преимущества sandbox нельзя переносить на agent-workflow.

## Что здесь является нашим синтезом

Короткие routes `fix|feature|product|cross-repo|infra`, content-bound approval/check/review, завершение `infra` только как локальной подготовки без deploy-авторизации, безопасный non-overwrite init и самодостаточный skill — проектные решения agent-workflow. Они вдохновлены источниками, но не являются официальной методологией Anthropic, OpenAI или OpenSpec.

**Что пока не доказано:** что этот процесс ускоряет работу, уменьшает дефекты или обеспечивает безопасный deploy. Нет benchmark и заявлений о процентах улучшения. Для оценки нужны заранее заданные критерии, сравнимые задачи, зафиксированные версии инструментов, повторные прогоны и отчёт об ограничениях. Размер чужой инфраструктуры и число агентов не заменяют такого измерения.
