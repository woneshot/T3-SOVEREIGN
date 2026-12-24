<div align="center">
  <img src="./.github/readme/banner.svg" alt="T3 Sovereign — личная надстройка над T3 Code" width="100%" />
</div>

<p align="center">
  <strong>Личная надстройка над T3 Code для параллельной работы кодовых агентов.</strong><br />
  <a href="./README.md">English</a> ·
  <a href="#что-я-добавил">Что я добавил</a> ·
  <a href="#архитектура">Архитектура</a> ·
  <a href="#запуск">Запуск</a> ·
  <a href="#лицензия-и-благодарности">Лицензия</a>
</p>

> [!NOTE]
> T3 Sovereign — независимый неофициальный форк [T3 Code](https://github.com/pingdotgg/t3code). Проект не связан с T3 Tools, Inc. и не одобрен ими.

## Что это

T3 Code — локальная точка управления кодовыми агентами: он запускает Claude Code, Codex, OpenCode и другие CLI на вашей машине и даёт им общий интерфейс.

Я форкнул его, потому что хотел более собранный и предсказуемый сценарий поверх того же движка:

- начинать сессию из проекта или черновика без лишних меню;
- один раз описать **профиль исполнения** и переиспользовать его в новых ветках, делегировании и MCP;
- запускать именованную **команду** агентов параллельно, каждый в собственном Git worktree;
- хранить **память проекта** прямо в репозитории, чтобы следующий агент сразу получал контекст, а не начинал с нуля.

T3 Sovereign — мой рабочий десктоп-инструмент для собственных репозиториев.

## Что я добавил

### Рабочее пространство Home и Agents

Собранный стартовый экран для запуска сессий и недавней работы плюс страница Agents с активными сессиями, расходом контекста, субагентами и запуском команд.

Код: [`apps/web/src/nexus/`](./apps/web/src/nexus), [`apps/web/src/components/agents/`](./apps/web/src/components/agents)

### Профили исполнения

Переиспользуемые роли: модель и уровень рассуждений, режим прав, режим взаимодействия и инструкции. Профиль проверяется по живому каталогу провайдеров и моделей до старта ветки или делегирования.

Код: [`packages/contracts/src/executionProfiles.ts`](./packages/contracts/src/executionProfiles.ts), [`packages/shared/src/executionProfiles.ts`](./packages/shared/src/executionProfiles.ts), [`apps/server/src/executionProfiles/`](./apps/server/src/executionProfiles), [`apps/web/src/components/settings/ExecutionProfilesSettings.tsx`](./apps/web/src/components/settings/ExecutionProfilesSettings.tsx)

### Пресеты команд

Именованные наборы профилей. Запуск команды создаёт отдельную ветку и worktree каждому участнику от выбранной ветки. Если стартовала только часть команды, карточка сохраняет прогресс и дозапускает оставшихся.

Код: [`packages/contracts/src/teamPresets.ts`](./packages/contracts/src/teamPresets.ts), [`apps/web/src/components/agents/TeamPresetLaunchCard.tsx`](./apps/web/src/components/agents/TeamPresetLaunchCard.tsx), [`apps/web/src/components/agents/useTeamPresetLaunch.ts`](./apps/web/src/components/agents/useTeamPresetLaunch.ts)

### Память проекта

Компактный блок с маркерами в `AGENTS.md` даёт всем агентам общий долговечный контекст. Его можно создать, посмотреть и обновить из приложения; текст вне маркеров остаётся нетронутым.

Код: [`AGENTS.md`](./AGENTS.md), [`apps/server/src/intelligence/`](./apps/server/src/intelligence), [`apps/web/src/components/intelligence/`](./apps/web/src/components/intelligence), [`packages/contracts/src/intelligence.ts`](./packages/contracts/src/intelligence.ts)

### Десктопная оболочка

Electron-приложение поднимает тот же локальный сервер и веб-клиент. В форке есть исправления Windows-сборки для увеличенного payload и установки рядом с другой версией.

Код: [`apps/desktop/`](./apps/desktop), [`scripts/build-desktop-artifact.ts`](./scripts/build-desktop-artifact.ts)

На ветке также остались более ранние экспериментальные экраны: граф исполнения, телеметрия, readonly-обзор Git-worktree и лаборатория бенчмарков. Они помогают во время итераций, а основной ежедневный сценарий — то, что описано выше.

## Архитектура

```mermaid
flowchart LR
  subgraph Clients
    Web["Веб-интерфейс<br/>apps/web"]
    Desktop["Десктопная оболочка<br/>apps/desktop"]
  end

  subgraph Server["Локальный сервер · apps/server"]
    RPC["WebSocket RPC<br/>сервисы Effect"]
    Orchestrator["Оркестрация v2"]
    Memory["Память проекта<br/>AGENTS.md"]
  end

  DB[("SQLite")]
  Agents["CLI агентов<br/>Claude Code · Codex · OpenCode · …"]
  Repo["Ваш репозиторий<br/>рабочая копия + Git worktrees"]

  Web --> RPC
  Desktop --> RPC
  RPC --> Orchestrator
  Orchestrator --> DB
  Orchestrator --> Agents
  Agents --> Repo
  Orchestrator --> Repo
  RPC --> Memory
  Memory --> Repo
```

Код держится на трёх правилах:

- **Сначала контракты.** Формы сообщений описаны схемами Effect в `packages/contracts`, поэтому сервер, веб, десктоп и тесты работают с одними определениями.
- **Сервер на сервисах Effect.** Оркестрация, провайдеры, Git и хранение собраны как Effect-сервисы, а не спрятаны по обработчикам маршрутов.
- **Форк ближе к upstream.** Основная часть `apps/server`, адаптеры провайдеров и мобильные клиенты остаются из T3 Code. Мои изменения сосредоточены в веб-пространстве, контрактах профилей и команд, памяти проекта и упаковке десктопа. Так проще подтягивать быстрые изменения upstream.

```text
apps/web        React-интерфейс рабочего пространства
apps/desktop    Electron-оболочка вокруг локального сервера и веба
apps/server     WebSocket RPC, оркестрация, провайдеры, SQLite
packages/       Контракты, общая логика, клиентский runtime, адаптеры
docs/           Руководства пользователя и инженерные заметки
```

## Запуск

Нужны [Vite+](https://viteplus.dev/guide/) (`vp` ставит закреплённую версию Node) и хотя бы один авторизованный CLI агента, например после `claude auth login` или `codex login`.

```sh
vp i
vp run dev          # сервер + веб-интерфейс
vp run dev:desktop  # Electron-приложение
```

Состояние разработки по умолчанию лежит в `~/.t3/dev`; параметр `--home-dir <path>` позволяет держать эксперименты отдельно. `vp run dev --share` открывает веб-интерфейс через Tailscale.

Локальные десктопные сборки:

```sh
vp run dist:desktop:win    # установщик для Windows
vp run dist:desktop:dmg    # macOS (собирать на macOS)
vp run dist:desktop:linux  # AppImage (собирать на Linux)
```

Предварительные требования, WSL, упаковка и диагностика описаны в [руководстве по разработке](./docs/operations/00_development.md).

## Проверки

```sh
vp run check:changed HEAD              # быстрые проверки текущего diff
vp run check                           # формат, линтер, типы, Astro
vp run i18n:check                      # каталоги переводов совпадают с исходниками
vp test run packages/shared/src/executionProfiles.test.ts packages/shared/src/teamPresets.test.ts
```

В проекте включены Effect-aware линтер (`effect-tsgo` через `vp run check`), React Compiler и одиннадцать локализаций веб-интерфейса. Мобильные клиенты пришли из upstream T3 Code и в этом форке не меняются.

## Границы и ограничения

- Это личный форк, а не хостинговый сервис. Вы используете собственные подписки или API-ключи агентов.
- Основной фокус — веб и десктоп. Мобильное приложение остаётся из upstream T3 Code.
- Команда создаёт независимые worktree; она не делит задачу автоматически, не мержит ветки и не разрешает конфликты. Для интеграции используйте профиль оркестратора или явные следующие шаги.
- Upstream T3 Code быстро развивается. Я переношу выбранные изменения, а не гонюсь за каждым коммитом.

## Лицензия и благодарности

T3 Sovereign построен на [T3 Code](https://github.com/pingdotgg/t3code) под лицензией MIT. Сервер, адаптеры провайдеров, мобильные клиенты и документация T3 Code — работа авторов и контрибьюторов T3 Code.

Этот репозиторий **неофициальный и не связан с T3 Tools, Inc.** Название, словесный знак, логотип и иконки T3 Code принадлежат T3 Tools, Inc. и не покрываются лицензией MIT; см. [TRADEMARK.md](./TRADEMARK.md).

Мои изменения в форке распространяются по той же [MIT License](./LICENSE).
