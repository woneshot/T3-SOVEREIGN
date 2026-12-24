<div align="center">
  <img src="./.github/readme/banner.svg" alt="T3 Sovereign — a personal workspace layer over T3 Code" width="100%" />
</div>

<p align="center">
  <strong>A personal workspace layer over T3 Code for running coding agents in parallel.</strong><br />
  <a href="./README.ru.md">Русский</a> ·
  <a href="#what-i-built">What I built</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#attribution-and-license">Attribution</a>
</p>

> [!NOTE]
> T3 Sovereign is an independent, unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with or endorsed by T3 Tools, Inc.

## What this is

T3 Code is a local control plane for coding agents: it runs Claude Code, Codex, OpenCode, and other CLIs on your machine and gives them one interface.

I forked it because I wanted a smaller, more opinionated workflow on top of that engine:

- start a session from a project or a scratch workspace without hunting through menus;
- define **execution profiles** once, then reuse them across new threads, delegation, and MCP;
- launch a named **team** of agents in parallel, each in its own Git worktree;
- keep durable **project memory** in the repository so the next agent starts with context instead of starting cold.

T3 Sovereign is where I build and use that layer. It is a working desktop app I use on my own repositories.

## What I built

### Agent workspace

A focused home screen for starting sessions and seeing recent work, plus an Agents page with active sessions, context usage, subagents, and team launches.

Code: [`apps/web/src/nexus/`](./apps/web/src/nexus), [`apps/web/src/components/agents/`](./apps/web/src/components/agents)

### Execution profiles

Reusable role presets that bundle model and reasoning preference, permission mode, interaction mode, and instructions. The server resolves each profile against the live provider and model catalog before a thread or delegation starts.

Code: [`packages/contracts/src/executionProfiles.ts`](./packages/contracts/src/executionProfiles.ts), [`packages/shared/src/executionProfiles.ts`](./packages/shared/src/executionProfiles.ts), [`apps/server/src/executionProfiles/`](./apps/server/src/executionProfiles), [`apps/web/src/components/settings/ExecutionProfilesSettings.tsx`](./apps/web/src/components/settings/ExecutionProfilesSettings.tsx)

### Team presets

Named rosters of profiles. Launching a team starts one thread per member in an isolated worktree based on the selected session's branch. If only part of a team starts, the card keeps that progress and retries only the remaining members.

Code: [`packages/contracts/src/teamPresets.ts`](./packages/contracts/src/teamPresets.ts), [`apps/web/src/components/agents/TeamPresetLaunchCard.tsx`](./apps/web/src/components/agents/TeamPresetLaunchCard.tsx), [`apps/web/src/components/agents/useTeamPresetLaunch.ts`](./apps/web/src/components/agents/useTeamPresetLaunch.ts)

### Project memory

A compact, marked block in the repository's `AGENTS.md` gives every agent the same durable context. You can initialize, inspect, and refresh it from the app, and everything outside the markers stays untouched.

Code: [`AGENTS.md`](./AGENTS.md), [`apps/server/src/intelligence/`](./apps/server/src/intelligence), [`apps/web/src/components/intelligence/`](./apps/web/src/components/intelligence), [`packages/contracts/src/intelligence.ts`](./packages/contracts/src/intelligence.ts)

### Desktop shell

The Electron app runs the same local server and web client. The fork includes Windows packaging fixes for larger payloads and side-by-side installs.

Code: [`apps/desktop/`](./apps/desktop), [`scripts/build-desktop-artifact.ts`](./scripts/build-desktop-artifact.ts)

The branch also holds a few earlier exploration screens: a live execution graph, telemetry, read-only Git worktree coordination, and a benchmark lab. They help while I iterate, and the workflow above is the part I use every day.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    Web["Web UI<br/>apps/web"]
    Desktop["Desktop shell<br/>apps/desktop"]
  end

  subgraph Server["Local server · apps/server"]
    RPC["WebSocket RPC<br/>Effect services"]
    Orchestrator["Orchestration v2"]
    Memory["Project memory<br/>AGENTS.md"]
  end

  DB[("SQLite")]
  Agents["Agent CLIs<br/>Claude Code · Codex · OpenCode · …"]
  Repo["Your repository<br/>working tree + Git worktrees"]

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

Three ideas keep the codebase manageable:

- **Contracts first.** Wire shapes live in `packages/contracts` as Effect schemas, so the server, web, desktop, and tests all share the same definitions.
- **Effect services on the server.** Orchestration, providers, Git, and persistence are composed as Effect services instead of being buried in route handlers.
- **Keep the fork close to upstream.** Most of `apps/server`, the provider adapters, and the mobile clients are still T3 Code. My changes concentrate in the web workspace, the execution-profile and team-preset contracts, project memory, and desktop packaging. That keeps rebasing against a fast-moving upstream realistic.

```text
apps/web        React workspace UI
apps/desktop    Electron shell around the local server and web app
apps/server     WebSocket RPC, orchestration, providers, persistence
packages/       Contracts, shared logic, client runtime, provider adapters
docs/           User guides and engineering notes
```

## Getting started

Requirements: [Vite+](https://viteplus.dev/guide/) (`vp`, which provides the pinned Node version) and at least one authenticated agent CLI on the machine, such as `claude auth login` or `codex login`.

```sh
vp i
vp run dev          # server + web UI
vp run dev:desktop  # Electron desktop app
```

Dev state defaults to `~/.t3/dev`; pass `--home-dir <path>` to keep experiments isolated. Use `vp run dev --share` to expose the web UI over Tailscale.

Local desktop artifacts:

```sh
vp run dist:desktop:win    # Windows installer
vp run dist:desktop:dmg    # macOS (run on macOS)
vp run dist:desktop:linux  # AppImage (run on Linux)
```

See [Development](./docs/operations/00_development.md) for prerequisites, WSL, packaging, and troubleshooting.

## Checks

```sh
vp run check:changed HEAD              # fast checks for the current diff
vp run check                           # format, lint, type check, Astro check
vp run i18n:check                      # UI catalogs match source
vp test run packages/shared/src/executionProfiles.test.ts packages/shared/src/teamPresets.test.ts
```

The repo uses Effect-aware linting (`effect-tsgo` via `vp run check`), the React Compiler, and eleven localized web catalogs. Mobile clients come from upstream T3 Code and are not customized in this fork.

## Scope and known limits

- This is a personal fork, not a hosted product. You bring the agent subscriptions or API keys you already use.
- Web and desktop are the focus. Mobile remains the upstream T3 Code app.
- Team launches create independent worktrees; they do not automatically split a task, merge branches, or resolve conflicts. Use an orchestrator profile or explicit follow-up steps when integration is needed.
- Upstream T3 Code moves quickly. I sync selected changes instead of mirroring every commit.

## Attribution and license

T3 Sovereign is built on [T3 Code](https://github.com/pingdotgg/t3code), which is licensed under the MIT License. The T3 Code server, provider adapters, mobile clients, and documentation remain the work of the T3 Code authors and contributors.

This repository is **unofficial and not affiliated with T3 Tools, Inc.** The T3 Code name, wordmark, logo, and application icons belong to T3 Tools, Inc. and are not covered by the MIT license; see [TRADEMARK.md](./TRADEMARK.md).

My changes in this fork are released under the same [MIT License](./LICENSE).
