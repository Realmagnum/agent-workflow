# agent-workflow

Небольшой локальный CLI для работы с AI-агентом: **описать → согласовать → изменить → проверить → независимо проверить → завершить**.

[English](docs/README.en.md) · [Маршруты](docs/workflows.md) · [Безопасность](docs/safety.md) · [Источники](docs/research.md)

Это самостоятельный проект, вдохновлённый [sortedmap/decomposition-pattern](https://github.com/sortedmap/decomposition-pattern), а не полный форк. Вместо обязательной фабрики микросервисов и длинного конвейера — короткие маршруты и проверяемые свидетельства. Никакого навязанного стека приложения.

## Требования

- Node.js **22.20 или новее** и Git.
- Целевой проект — Git-репозиторий.
- У самого CLI нет runtime-зависимостей; устанавливать npm-пакеты для него не требуется.

CLI запускается **из корня целевого Git-репозитория** (не из вложенного каталога). Его исходники могут лежать отдельно. В примерах замените `/path/to/agent-workflow` своим путём; `bin/agent-workflow.mjs` относится к каталогу исходников CLI, а создаваемые файлы — к текущему целевому репозиторию.

## Первый change за несколько шагов

```sh
cd /path/to/your-git-project
node /path/to/agent-workflow/bin/agent-workflow.mjs doctor
node /path/to/agent-workflow/bin/agent-workflow.mjs init --tool opencode --dry-run
node /path/to/agent-workflow/bin/agent-workflow.mjs init --tool opencode
node /path/to/agent-workflow/bin/agent-workflow.mjs new fix-empty-input --route fix --title "Обработать пустой ввод"
```

1. Откройте `.agent-workflow/changes/fix-empty-input/brief.md`. Опишите проблему, ожидаемый результат, границы, риски и конкретную команду проверки. Сделайте это **до** согласования.
   Агент переводит запрос в короткие наблюдаемые требования. Замените заготовку в brief, например:

   ```md
   ## Micro-Spec
   - MS-001: При очистке поля поиска снова видны все строки.
   ```

   Добавляйте по одной строке на требование с уникальным номером `MS-001`…`MS-999`. Для большой задачи можно взять требования из Spec Kit или OpenSpec. Согласуется именно текст в brief. [Пример с четырьмя требованиями](examples/brief.md).

2. Владелец задачи читает brief и явно согласовывает его:

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs approve fix-empty-input --by "Ирина"
```

3. Попросите агента реализовать только согласованный объём. Затем запустите реальную проверку проекта. Например, **если** в проекте есть указанный тест:

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs check fix-empty-input -- node --test test/empty-input.test.mjs
```

4. Независимый reviewer читает diff, brief и логи. Для каждого ID добавляет `--result` с итогом, путями к реализации и тесту от корня проекта через `/` и наблюдаемым результатом. Замените пути и выводы на реальные:

```sh
node /path/to/agent-workflow/bin/agent-workflow.mjs review fix-empty-input --by "Олег" --note "Проверил очистку фильтра" --result "MS-001 verified | src/search.js | test/empty-input.test.mjs | После очистки видны все 12 строк"
node /path/to/agent-workflow/bin/agent-workflow.mjs finish fix-empty-input
node /path/to/agent-workflow/bin/agent-workflow.mjs status fix-empty-input
```

Если проверяете сами, укажите своё имя и добавьте `--self` к той же команде с результатами. `finish` пометит самооценку как `self-reviewed; independence not verified`.

`verified` — поведение подтверждено, `partial` — проверено частично, `failed` — получен неверный результат. Для последних двух можно поставить `-` вместо отсутствующего пути. Например: `--result "MS-002 partial | src/search.js | - | Не проверено на телефоне"`. `status` покажет пробелы, `finish` потребует `verified` по всем ID. CLI сверяет файлы с проверенной версией проекта; соответствие теста требованию оценивает reviewer.

При обновлении выполните `init --update --tool opencode` (подставьте свой инструмент). Задачи до 0.3.0 завершаются по старым правилам без `--result`.

`finish` проверяет актуальность согласования, успешного запуска и ревью. Он **не делает commit, push, PR, публикацию или deploy**. Для `infra` он завершает **только локальную подготовку** и сообщает: `Preparation completed locally. Applying infrastructure changes is NOT authorized.` Разрешение на применение получают отдельно.

## Команды

Ниже полный интерфейс; при запуске из другого репозитория используйте абсолютный путь к CLI.

```text
node bin/agent-workflow.mjs init [--tool opencode|claude|codex|generic] [--dry-run] [--update]
node bin/agent-workflow.mjs new [slug] --route fix|feature|product|cross-repo|infra --title "..."
node bin/agent-workflow.mjs approve <slug> --by "name"
node bin/agent-workflow.mjs check <slug> [--timeout seconds] -- <program> [args]
node bin/agent-workflow.mjs review <slug> --by "name" --note "..." [--self] --result "MS-001 verified | code | test | observation" ...
node bin/agent-workflow.mjs abandon <slug> --reason "..."
node bin/agent-workflow.mjs finish <slug>
node bin/agent-workflow.mjs status [slug] [--json]
node bin/agent-workflow.mjs doctor
```

`slug` — короткое имя задачи, например `fix-empty-input`; его можно не указывать, тогда он сгенерируется из title (например, `Исправить вход` → `ispravit-vkhod`). `abandon` помечает ненужную задачу и сохраняет историю. `status --json` даёт машинно-читаемое состояние. `doctor` проверяет окружение, ignore-правила, lock и незавершённые проверки; он не заменяет чтение diff и логов.

## Что появляется в проекте

- `init`: `.agent-workflow/config.json`, `.agent-workflow/.gitignore` (игнорирует `/changes/` и `/lock`, оставляя config видимым) и самодостаточный skill для выбранного инструмента:

  | `--tool` | Skill |
  | --- | --- |
  | `opencode` | `.opencode/skills/agent-workflow/SKILL.md` |
  | `claude` | `.claude/skills/agent-workflow/SKILL.md` |
  | `codex` | `.agents/skills/agent-workflow/SKILL.md` |
  | `generic` | Без skill; работайте по документации |

- `new`: `.agent-workflow/changes/<slug>/brief.md` и `state.json`.
- `check`: `runs/<id>/start.json`, `stdout.log`, `stderr.log` и финальный `result.json` (метаданные версии 1) внутри change. Начальная запись остаётся для разбора прерываний; финальная сохраняет команду, timeout, окружение (Node, Git, платформа, cwd), exit, отпечатки до/после и хеши логов и не перезаписывается. Логи хранят исходные байты, включая бинарный вывод. Перед review/finish и в status проверяется наличие result/logs и их целостность. События и текущее состояние — в атомарно обновляемом `state.json`, без отдельного event journal; команды записи используют один writer-lock `.agent-workflow/lock` с проверкой владельца.

`init` создаёт вложенный `.agent-workflow/.gitignore`, а не меняет корневой `.gitignore`. Не игнорируйте весь `.agent-workflow`: config должен оставаться входом проверки. Runtime-логи могут содержать чувствительные данные — не коммитьте их; игнорирование не удаляет уже tracked файлы из Git.

`init --dry-run` показывает план без записи. Конфликтующие существующие файлы не перезаписываются, чужие каталоги не удаляются. `init --update --tool ...` явно обновляет сгенерированные config/skill и может переключить инструмент; старые skill-файлы остаются, их можно удалить вручную.

## Что означает «проверено»

После обновления до 0.2.0 повторите `check` и `review`: теперь каждый файл хешируется отдельно. Если `check` потеряет блокировку, `status` покажет прерванную проверку. Перед повтором проверьте процессы и логи.

Согласование привязано к хешу brief. Проверка и ревью привязаны к отпечатку содержимого Git-workspace и версии brief; изменение учитываемых исходников делает свидетельства неактуальными. Весь `.agent-workflow/changes/` и lock исключены из отпечатка; brief проверяется отдельно. Учитываются tracked файлы и неигнорируемые untracked файлы; игнорируемые untracked зависимости и артефакты — нет. `config.json` включается по обычным Git-правилам (tracked либо неигнорируемый untracked).

`check` запускает программу с `shell: false`, таймаутом по умолчанию **120 секунд** (задаётся `--timeout`, максимум 3600) и `maxBuffer` **8 MiB**; ошибка запуска, превышение лимита, nonzero exit или изменённые входы не дают passed. На POSIX по таймауту CLI пытается завершить группу процессов, но потомки могут остаться; на Windows гарантирован только прямой процесс — перед повтором проверьте оставшиеся процессы и внешние эффекты. `npm.cmd` напрямую с `shell: false` не запускается: используйте `node` и JS-entry runner либо явно выбранный shell, понимая его риски. CI проверяет Windows на Node 22 и 24.

Отпечаток не сертифицирует Git index/HEAD, окружение и зависимости. Submodule учитывается по зафиксированному в индексе commit SHA (gitlink), а не по содержимому его рабочего дерева. CLI также не сверяет автоматически команду check с командами приёмки в brief — это обязанность владельца и reviewer. Проект остаётся **пилотом**, не доказанной системой контроля качества.

**Exit 0 не доказывает, что тесты вообще запускались.** CLI не считает тесты и не оценивает полноту покрытия. Выберите команду и флаги runner, которые завершаются ошибкой при отсутствии тестов; проверьте отчёт. Не используйте разрешающий пустую выборку режим вроде `--passWithNoTests` для обязательного gate.

Review — записанное заявление, не проверка личности. По умолчанию CLI требует имя reviewer, отличное от имени approver без учёта регистра (краевые пробелы убираются); `--self` явно записывает самооценку с пометкой, что независимость не проверена. CLI не аутентифицирует людей и не знает автора кода. CLI не запускает других агентов и не изолирует команды: они получают права текущего пользователя. Подробнее — [границы защиты и восстановление](docs/safety.md).

## Необязательный OpenSpec

Для больших требований можно отдельно использовать **OpenSpec 2.4.1**, установив именно эту версию по upstream-инструкции. Это не runtime-зависимость agent-workflow, не встроенная интеграция и не условие быстрого старта. Ссылки на спецификации внесите в brief; изменение согласованного содержания требует нового согласования. Миграция старых opsx-workflow — в [исследовании](docs/research.md).

Проект не заявляет доказанного ускорения разработки или гарантии безопасности. Полезность процесса нужно измерять на собственных задачах, а не выводить из количества агентов.
