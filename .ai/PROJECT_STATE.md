# T3 Code Project State

## Product

T3 Code is a minimal GUI for coding agents. A Node WebSocket server wraps provider CLIs and agents and serves web, desktop, and mobile clients. It is an open source "bring-your-own-subscription" alternative to hosted coding-agent apps.

## Current implementation focus

- NEXUS workspace UI in `apps/web` with Home, Agents, Execution, Telemetry, and Project Intelligence views.
- Parallel Agents workbench backed by real thread, subagent, workflow, popout, and context-window state.
- Environment-scoped DeepSeek execution profiles (Instant, Standard, High, Maximum, Orchestrator, Reviewer, Monitor, Research) with editable model, reasoning, permission, role, and instruction settings; resolved server-side against live provider capabilities for threads, delegation, and MCP tools.
- Environment-scoped default execution profile seeded into new and reusable empty web drafts, with selected drafts reconciled after profile edits and dangling references cleared during normalization.
- Environment-scoped team presets (built-in DeepSeek Core Team and DeepSeek Review Board) composed of execution-profile members with instructions, editable in Settings, launchable from the Agents workbench with partial-retry progress and thread groups, and exposed through MCP capabilities/create_threads with idempotent replay metadata.
- Execution-profile and team-preset polish: typed resolver diagnostics localized in 11 web catalogs, protected settings drafts on modal close and route leave, managed runtime-mode ceiling enforcement in profile and team UI, started-member progress across partial launches, and resolved profile names in Benchmark Lab run details.
- Live execution graph and telemetry views (`/execution`, `/telemetry`) over persisted orchestration v2 projections, backed by a bounded `executionOverview.subscribe` RPC with coalesced live updates, selected-node inspection, and localized provider/model/timing/token summaries.
- Project Intelligence server service and file-based memory under `.ai/`, exposed through contracts, WebSocket RPC, MCP tools (`t3_project_intelligence_inspect`, `t3_project_intelligence_context_pack`, `t3_project_intelligence_refresh`), and the Intelligence page. MCP inspect returns compact status without file contents, context-pack defaults to quick mode, and refresh is an explicit full-access write serialized to keep memory generations consistent.
- Benchmark Lab (`/benchmarks`): environment-scoped suites over fixed Git commits comparing execution profiles and team presets, with command or manual verification, isolated per-member worktrees, bounded attempts/threads, nullable usage/cost reporting, manual review verdicts, live snapshots, and interrupted-run recovery.
- Git coordination (`/coordination`): environment-scoped read-only snapshot of persisted worktree sessions, local working tree and upstream state, task-folder repositories, attention reasons, and linked pull requests, backed by bounded `gitCoordination.subscribe` with coalesced live updates, manual Refresh for eventless file changes, sidebar/command-palette navigation, and localized UI.
- NEXUS desktop verification hardening: benchmark command checks run as one platform shell script in the attempt worktree, Execution and Telemetry parse UTC minute ticks correctly, team group headers label Active/Total, and Home notes when only recent sessions are listed.
- Existing orchestration v2, subagents, workflows, worktrees, provider adapters, and settings remain the execution backbone.

## Non-negotiable constraints

- Performance without compromise: avoid unnecessary websocket payloads and continuously repainting animations.
- Remote-ready architecture across local, relay, and tunnel connections; do not bake localhost origins into dev bundles.
- Support web, desktop, and mobile surfaces; shared wire changes belong in `packages/contracts`.
- Localize user-facing copy through the committed catalogs; regenerate with `vp run i18n:generate`.
- Server features are Effect services with thin transport handlers; see `docs/internals/02_effect-services.md`.
- Preserve user-authored instructions in `AGENTS.md`. Project Intelligence only updates its marked section.

## Verification snapshot

- NEXUS desktop audit and fixes (code commit `cc99f8ad3f`): real Electron QA at approximately 1110, 520, and 403 px verified 8 sessions, 7 worktrees, and 9 completed runs after real team and benchmark activity with zero horizontal overflow, no console or page errors, and no runtime errors in the last 1500 server trace lines. Fixed two defects found during QA: local-time parsing of UTC minute ticks made recent Execution/Telemetry runs read "just now", and Windows benchmark verification commands with quotes were mangled by `cmd.exe` argv. Added `ProcessRunner.runInShell`, clear Active/Total group headers, and a Home subset note.
- Paid DeepSeek desktop audit: 4 additional real calls (2-member team + 2 benchmark attempts) brought cumulative isolated QA usage to 9 completed provider turns across 8 sessions: 494,086 input (300,327 cached), 1,393 output (396 reasoning), estimated $0.061601262 (UI rounds to $0.06), all priced with 0 unpriced records. The first file benchmark exposed the Windows quoting bug despite correct agent output; after the fix the same suite passed 1/1 with `verified result.txt`, 631 output tokens, and $0.010362516. Live `C:\Users\woneshot\.t3\userdata` and live `.codex-opencode` were not written.
- Verification hardening checks: 3 server test files (16 passed, 5 skipped) plus executionGraphView (3 tests); `vp run check:changed HEAD --compact` against `aa393b7aa5eb` passed format, check, Knip, GraphQL, i18n, 4 affected test files, and React Compiler; `vp run --filter @t3tools/web build` built 8186 modules; `vp run i18n:check` and `vp run knip:check` passed. New guide `docs/user/nexus.md` is indexed in `docs/user/README.md` and `docs/README.md` and passes `vp fmt --check`; Blume validation reports only the pre-existing broken link in `docs/user/custom-frontends.md:34`. The desktop dev session was stopped and ports 13903/5863/9223 are free.
- Desktop QA (real Electron 44.10.1, isolated `nexus-paid-qa` state): verified Home, Agents, Execution, Telemetry, Coordination, Intelligence, Benchmark Lab, execution-profile/team-preset settings, paid thread, and benchmark thread at 1100 px, 520 px, and 402 px (Electron minimum 400 px) with zero horizontal overflow, empty console/page errors, and no server runtime errors; only environment shell-probe and pre-existing list-recycling warnings. The dev desktop session was stopped and ports 13903/5863/9223 released.
- Paid DeepSeek (codex → opencode-go / deepseek-v4.1-flash): 5 real calls across 4 sessions in isolated QA state — 162,767 total input tokens (100,656 uncached + 62,111 cached), 69 output tokens (47 reasoning), estimated $0.030652266 (UI rounds to $0.03) with 100% pricing coverage and 0 unpriced records. The fifth call from the Electron composer replied `DESKTOP_OK` in 5.1s. Live userdata and live `.codex-opencode` were not written.
- Scope: no files under `apps/mobile` or `apps/mobile-nitro` changed across `c8f22a77^..HEAD`; mobile remains out of scope. Paid `evals/mcp-tool-use` was not run because `.env`/API keys are absent.
- NEXUS final integration: `vp run check` passed format for 9348 files and lint/type check for 8881 files; `vp run report:wire run --only server` passed (Remote 250.6 KiB composite / 3.73 MiB decoded; Uncompressed 3.75 MiB / 3.74 MiB). Browser QA across all NEXUS routes at 1280 px and 390 px showed real persisted execution, telemetry, coordination, and benchmark data with no horizontal overflow.
- Paid DeepSeek (codex → opencode-go / deepseek-v4.1-flash): 4 real calls in isolated QA state (~130K input / 63 output tokens, ~$0.03) verified PAID_OK, two-member TEAM_OK worktree launch, and Benchmark Lab Passed 1/1 with command verification; no server trace errors.
- Paid DeepSeek pricing note: Benchmark Lab cost is unknown until `deepseek-v4.1-flash` is mapped to `opencode_go/deepseek-v4.1-flash` via Usage custom model prices; the alias repriced existing usage to $0.03 with 100% coverage. Live userdata and live .codex-opencode were not written; paid MCP evals were not tested; mobile remains out of scope.
- Execution-profile/team-preset/Benchmark polish: 9 targeted test files (99 tests) passed; `vp run i18n:check`, `vp run knip:check`, `vp run --filter @t3tools/web build` (8186 modules), and `vp run check:changed HEAD --compact` passed. Isolated dev-state QA verified unsaved-edit guards, localized resolver and managed-policy diagnostics, blocked team launch above the managed runtime-mode ceiling, preserved partial-launch progress, resolved Benchmark profile names, and no horizontal overflow at 390 px.
- Polish limits: no paid provider, desktop run, or paid evals/mcp-tool-use was performed; QA used isolated dev state and the free Replay provider; mobile remains out of scope.
- Git coordination: 5 targeted test files (34 tests) and 3 sidebar/command-palette browser suites (33 tests) passed; isolated dev-state browser QA at 1280 px and 390 px verified real persisted worktrees, live sequence updates (`#877 -> #878`), thread and PR links, Refresh dirty/clean detection, and no horizontal overflow.
- `vp run i18n:check`, `vp run knip:check`, `vp run --filter @t3tools/web build` (8183 modules), and `vp run report:wire run --only server` (Remote 250.6 KiB / Uncompressed 3.75 MiB composite) passed.
- `vp run check:changed HEAD --compact` passed format, check, Knip, GraphQL, i18n, Astro, and React Compiler; 255 of 256 affected tests passed, with only the known Windows symlink EPERM in `apps/server/src/ws.test.ts`.
- Git coordination limits: no paid provider, desktop, or paid evals run was performed; orchestration events drive live updates while file-only Git changes without events appear after Refresh; mobile is out of scope.
- Benchmark Lab: 3 targeted test files (36 tests) passed; isolated dev-state browser QA verified suite creation and a command-verified run passing 1/1, with no horizontal overflow at 390 px; `vp run i18n:check`, `vp run knip:check`, `vp run --filter @t3tools/web build` (8176 modules), and `vp run report:wire run --only server` (Remote 250.6 KiB / Uncompressed 3.75 MiB composite) passed.
- `vp run check:changed HEAD --compact` for Benchmark Lab passed format, check, Knip, GraphQL, i18n, Astro, and React Compiler; only two pre-existing Windows-only test assertions failed (`ws.test.ts` symlink EPERM and `UsageService.test.ts` JSON-escaped Windows path).
- Benchmark Lab limits: no paid live-provider or desktop run was performed; QA used isolated dev state and the free Replay provider.
- MCP Project Intelligence: targeted handlers, service, budget, schema, contract, access, HTTP, and Claude read-only tests passed across focused runs; `vp run knip:check` passed. `mcpToolListJsonBytes` is 67419 bytes.
- `vp run check:changed HEAD --compact`: format, check, Knip, GraphQL, i18n, and Astro passed. The test step failed only in two pre-existing Windows-only cases in `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` (POSIX `/workspace` path assertion on Windows and symlink `EPERM`); separate targeted MCP and read-only allowlist suites passed.
- `vp test run` over 6 execution-overview-related files (90 tests): passed, covering persisted graph/telemetry projections, live completion streaming, fingerprint deduplication, RPC authorization, graph view grouping/capping, command-palette/sidebar logic, and client wire efficiency. Sidebar/CommandPalette browser suites (3 files, 33 tests) also passed.
- `vp run check:changed HEAD --compact`: format, check, Knip, GraphQL, Astro, i18n, and React Compiler passed; 258 of 259 affected tests passed, with only the pre-existing Windows symlink `EPERM` in `apps/server/src/ws.test.ts`. Unused patch checking was skipped because no dependency files changed.
- `vp run knip:check`, `vp run i18n:check`, and `vp run --filter @t3tools/web build` (8167 modules): passed.
- `vp run report:wire run --only server`: server wire-transfer ceilings passed in Remote (250.5 KiB composite / 3.73 MiB decoded) and Uncompressed (3.75 MiB / 3.74 MiB) modes; client wire-efficiency tests passed.
- Isolated dev-state browser QA at 1280 px and 390 px verified `/execution` and `/telemetry`, selected-node inspection, sidebar/command-palette navigation, no horizontal overflow at 390 px, hidden-tab pause behavior, and live event updates (`#662 -> #707 -> #720`) during a free DevReplay showcase turn. A stale waiting approval node from an interrupted run was verified no longer to count as active.
- No paid DeepSeek/ACP provider run or desktop build was exercised during this QA cycle.

The generated repository snapshot follows. A Project Intelligence refresh updates only the marked block below.

<!-- t3:project-intelligence:begin -->

# Project State

> Generated by T3 Code Project Intelligence at 2026-12-21T19:27:40.971Z.

## Identity

- Project: t3-code-theme
- Package: @t3tools/monorepo
- Description: The open-source control plane for coding agents.

## Confirmed repository facts

- Branch: `nexus`
- HEAD: `cc99f8ad3f` (fix(nexus): correct execution timing and benchmark checks)
- Working tree: clean

### Detected stacks

- TypeScript
- pnpm

### Top-level directories

- `apps/`
- `assets/`
- `docs/`
- `evals/`
- `infra/`
- `native/`
- `oxlint-plugin-t3code/`
- `packages/`
- `packaging/`
- `patches/`
- `release/`
- `scripts/`
- `skills/`
- `third-party-licenses/`

### Entry points and manifests

- `package.json`
- `pnpm-workspace.yaml`
- `tsconfig.base.json`
- `vite.config.ts`
- `README.md`
- `AGENTS.md`
- `t3.json`

### Available scripts

- `build`: `vp run --filter './apps/*' build`
- `build:desktop`: `vp run --filter @t3tools/desktop --filter t3 build`
- `build:desktop:bundle`: `vp run --filter @t3tools/desktop build:bundle`
- `build:marketing`: `vp run --filter @t3tools/marketing build`
- `build:resource-monitor`: `cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml`
- `check`: `vp run --filter @t3tools/marketing typecheck && effect-tsgo vp check`
- `check:changed`: `node scripts/check-changed.ts`
- `clean`: `rm -rf node_modules apps/*/node_modules packages/*/node_modules apps/*/dist apps/*/dist-electron packages/*/dist .vite-plus apps/*/.vite-plus packages/*/.vite-plus`
- `clip:whats-new`: `node scripts/whats-new-clip.ts`
- `dev`: `node scripts/dev-runner.ts dev`
- `dev:desktop`: `node scripts/dev-runner.ts dev:desktop`
- `dev:marketing`: `vp run --filter @t3tools/marketing dev`
- `dev:server`: `node scripts/dev-runner.ts dev:server`
- `dev:share`: `node scripts/dev-runner.ts dev --share`
- `dev:web`: `node scripts/dev-runner.ts dev:web`
- `dist:desktop:artifact`: `node scripts/build-desktop-artifact.ts`
- `dist:desktop:dmg`: `node scripts/build-desktop-artifact.ts --platform mac --target dmg`
- `dist:desktop:dmg:arm64`: `node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64`
- `dist:desktop:dmg:x64`: `node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch x64`
- `dist:desktop:linux`: `node scripts/build-desktop-artifact.ts --platform linux --target AppImage --arch x64`

## In progress in T3 Code

- No active T3 Code sessions were reported at refresh time.

## Tasks

- No tasks recorded in TASKS.json.

## Blockers

- No blockers recorded in BLOCKERS.json.

## Validation

- [passed] project-intelligence-tests, `vp test run apps/server/src/intelligence/ProjectIntelligence.test.ts`: 5 tests passed.
- [partial] changed-file-checks, `vp run check:changed c8117171 --compact`: Format, typecheck, Knip, GraphQL, i18n, Astro, and React Compiler passed. 406 of 407 affected tests passed; the single failure is the pre-existing Windows symlink EPERM in apps/server/src/ws.test.ts. The unused patches step failed on the existing Node 24 vs 26 / apps/docs peer-dependency setup.
- [passed] execution-profile-tests, `vp test run apps/web/src/composerDraftStore.test.ts apps/web/src/components/composerFooterLayout.test.ts packages/shared/src/executionProfiles.test.ts packages/shared/src/composerContextReferences.test.ts packages/contracts/src/settings.test.ts`: 5 test files, 100 tests passed. MCP service tests (58), project handler tests (14), AgentContextBudget tests (2), composerSend logic tests (7), and useComposerSelection browser tests (3) also passed separately.
- [passed] web-qa, `Isolated dev-state browser QA (1024 px and 390 px)`: Execution profile settings and composer picker render without clipping or overlap; profile create/edit/delete/restore works; fresh-draft launch persisted the resolved model, runtimeMode, interactionMode, and execution-profile context.
- [passed] i18n-check, `vp run i18n:check`: Catalogs match source in apps/web, apps/mobile, and apps/desktop.
- [passed] default-execution-profile-tests, `vp test run packages/contracts/src/settings.test.ts packages/shared/src/serverSettings.test.ts packages/shared/src/executionProfiles.test.ts apps/web/src/modelSelection.test.ts apps/web/src/composerDraftStore.test.ts apps/web/src/hooks/useHandleNewThread.test.ts apps/web/src/components/chat/composerSend.logic.test.ts apps/server/src/mcp/toolkits/environment/handlers.test.ts apps/server/src/mcp/advertisedJsonSchema.test.ts apps/server/src/provider/AgentContextBudget.test.ts`: 10 test files, 153 tests passed. The composer selection browser suite passed 4 tests separately.
- [partial] default-profile-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, GraphQL, i18n, Astro, and React Compiler passed. Only two pre-existing Windows symlink EPERM tests in apps/server/src/serverSettings.test.ts failed (40/42 passed); unused patch checking was skipped because no dependency files changed.
- [passed] default-profile-web-qa, `Isolated dev-state browser QA at 1280 px and 390 px`: DeepSeek Standard set as the default seeded a fresh draft with its resolved model and modes; editing the selected profile synced the draft from High to Max and Restore defaults synced it back to High; settings and composer layouts render without clipping at 390 px.
- [not-run] mcp-tool-use-evals, `evals/mcp-tool-use`: No API keys are present (.env absent). The MCP environment preference schema field is covered by AgentContextBudget.test.ts at 65355 bytes.
- [passed] translation-repair, `vp run i18n:check`: Restored 164 Russian and five each Japanese, Korean, and Chinese corrupted entries; all scanned catalogs contain no suspicious question-mark replacement text.
- [passed] i18n-check-guard, `vp run check scripts/i18n-check.ts`: Catalog corruption guard passes formatting, lint, and type checks.
- [passed] translation-fix-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, and i18n passed; unused patch check was skipped because no dependency files changed.
- [passed] team-preset-tests, `vp test run apps/server/src/mcp/OrchestratorMcpService.test.ts apps/server/src/mcp/toolkits/environment/handlers.test.ts apps/server/src/provider/AgentContextBudget.test.ts apps/server/src/telemetry/ProviderDimensions.test.ts apps/web/src/lib/teamPresetLaunch.test.ts apps/web/src/worktreeLayoutApproval.test.ts apps/web/src/components/settings/settingsSearch.test.ts apps/web/src/components/settings/SettingsSidebarNav.composition.browser.test.tsx apps/web/src/components/chat/composerSend.logic.test.ts packages/contracts/src/orchestratorMcp.test.ts packages/contracts/src/settings.test.ts packages/shared/src/teamPresets.test.ts packages/shared/src/serverSettings.test.ts packages/shared/src/composerContextReferences.test.ts`: 14 test files, 189 tests passed covering team preset contracts, shared resolver/context, MCP capabilities/create_threads and accepted-launch replay after preset/profile deletion, environment handlers, context budget, telemetry, launch logic, and settings navigation.
- [passed] team-preset-persistence, `vp test run apps/server/src/serverSettings.test.ts -t "persists team preset updates and deletions"`: Team presets persist to settings.json and clear cleanly when deleted.
- [partial] team-preset-changed-checks, `vp run check:changed 86db2b1f --compact`: Format, check, Knip, GraphQL, Astro, i18n, and React Compiler passed. Only two pre-existing Windows symlink EPERM tests in apps/server/src/serverSettings.test.ts failed; unused patches failed on the existing Node 24 vs 26.14.0 and apps/docs @astrojs/markdown-satteri peer-dependency setup.
- [passed] team-preset-web-build, `vp run --filter @t3tools/web build`: Built 8152 modules successfully.
- [passed] team-preset-web-qa, `Isolated dev-state browser QA at 1280 px and 390 px`: Verified /settings/team-presets, create/edit/delete/restore, Agents launch card, settings.json teamPresets persistence, and no horizontal overflow at 390 px. An ephemeral browser test verified partial launch progress survives prompt edits and was deleted after proof.
- [not-run] team-preset-mcp-evals, `evals/mcp-tool-use`: No API keys are present (.env absent). The MCP tool schema budget is covered by AgentContextBudget.test.ts at 66002 bytes.
- [passed] execution-overview-tests, `vp test run apps/server/src/executionOverview/ExecutionOverview.test.ts apps/server/src/auth/RpcAuthorization.test.ts apps/web/src/components/execution/executionGraphView.test.ts apps/web/src/components/CommandPalette.logic.test.ts apps/web/src/components/Sidebar.logic.test.ts packages/client-runtime/src/state/wireEfficiency.test.ts`: 6 test files, 90 tests passed covering persisted graph/telemetry projections, node and subagent status handling, live completion streaming, fingerprint deduplication, RPC authorization, graph view grouping/capping, command-palette/sidebar logic, and client wire efficiency.
- [passed] execution-overview-browser-tests, `vp test run apps/web/src/components/Sidebar.browser.test.tsx apps/web/src/components/CommandPalette.browser.test.tsx apps/web/src/components/CommandPalette.composition.browser.test.tsx`: 3 test files, 33 tests passed covering sidebar and command-palette navigation after adding Execution and Telemetry entries.
- [passed] benchmark-lab-tests, `vp test run apps/server/src/benchmarks/BenchmarkLab.test.ts apps/server/src/benchmarks/BenchmarkLab.logic.test.ts apps/server/src/auth/RpcAuthorization.test.ts`: 3 test files, 36 tests passed covering suite/run persistence, async worktree verification, usage/cost aggregation, attempt settling, and RPC authorization.
- [passed] benchmark-lab-i18n-check, `vp run i18n:check`: Catalogs match source in apps/web, apps/mobile, and apps/desktop after adding the '1 repeat' gt key to all 11 web catalogs.
- [passed] benchmark-lab-knip, `vp run knip:check`: No unused exports or files reported.
- [passed] benchmark-lab-web-build, `vp run --filter @t3tools/web build`: Built 8176 modules successfully.
- [passed] benchmark-lab-wire-benchmark, `vp run report:wire run --only server`: Server wire-transfer ceilings passed: Remote 250.6 KiB composite / 3.73 MiB decoded, Uncompressed 3.75 MiB / 3.74 MiB.
- [passed] benchmark-lab-web-qa, `Isolated dev-state browser QA (/benchmarks, 1154 px and 390 px)`: Verified suite creation, command verification passing 1/1 after the async worktreePath fix, '1 repeat' display, and no horizontal overflow at 390 px. Hidden-tab unmounting was removed so unsaved suite edits survive tab switches.
- [partial] benchmark-lab-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, GraphQL, i18n, Astro, and React Compiler passed. Only two pre-existing Windows-only test assertions failed: symlink EPERM in apps/server/src/ws.test.ts and JSON-escaped Windows path comparison in apps/server/src/usage/UsageService.test.ts. Unused patch checking was skipped because no dependency files changed.
- [not-run] benchmark-lab-paid-provider, `Paid DeepSeek/ACP provider run and desktop QA`: Not exercised. QA used isolated dev state and the free Replay provider; desktop was not separately tested and mobile remains out of scope by explicit user instruction.
- [passed] git-coordination-tests, `vp test run apps/server/src/git/GitCoordination.test.ts apps/server/src/git/GitCoordination.logic.test.ts apps/server/src/auth/RpcAuthorization.test.ts packages/contracts/src/rpc.test.ts packages/client-runtime/src/state/wireEfficiency.test.ts`: 5 test files, 34 tests passed covering worktree grouping and snapshot bounds, live event updates, RPC authorization, RPC registration, and client wire efficiency.
- [passed] git-coordination-browser-tests, `vp test run apps/web/src/components/Sidebar.browser.test.tsx apps/web/src/components/CommandPalette.browser.test.tsx apps/web/src/components/CommandPalette.composition.browser.test.tsx`: 3 test files, 33 tests passed covering sidebar and command-palette navigation after adding Coordination.
- [passed] git-coordination-i18n-check, `vp run i18n:check`: Catalogs match source in apps/web, apps/mobile, and apps/desktop after adding 47 new Coordination keys across all 11 web catalogs.
- [passed] git-coordination-knip, `vp run knip:check`: No unused exports, files, or dependencies reported.
- [passed] git-coordination-web-build, `vp run --filter @t3tools/web build`: Built 8183 modules successfully with React Compiler.
- [passed] git-coordination-wire-benchmark, `vp run report:wire run --only server --out C:\Users\woneshot\AppData\Local\Temp\nexus-git-coordination-wire`: Server wire-transfer ceilings passed: Remote 250.6 KiB composite (226.0 KiB RX / 24.6 KiB TX) / 3.73 MiB decoded; Uncompressed 3.75 MiB (3.69 MiB RX / 62.3 KiB TX) / 3.74 MiB decoded.
- [passed] git-coordination-web-qa, `Isolated dev-state browser QA (/coordination, 1280 px and 390 px)`: Verified environment-scoped 5-worktree snapshot from persisted QA state, sidebar and command-palette navigation, thread and PR links, live sequence #877 -> #878 after navigation, manual Refresh detecting and clearing a real dirty file, and no horizontal overflow at 390 px.
- [partial] git-coordination-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, GraphQL, i18n, Astro, and React Compiler passed. 255 of 256 affected tests passed; the only failure is the pre-existing Windows symlink EPERM in apps/server/src/ws.test.ts. Unused patch checking was skipped because no dependency files changed.
- [not-run] git-coordination-paid-provider, `Paid DeepSeek/ACP provider, desktop, and paid evals`: No paid provider, desktop run, or paid evals/mcp-tool-use run was performed; QA used isolated dev state and existing persisted data. Desktop was not separately tested, MCP tool schemas and model-facing text were unchanged, and mobile remains out of scope by explicit user instruction.
- [passed] execution-profile-polish-tests, `vp test run packages/shared/src/executionProfiles.test.ts packages/shared/src/teamPresets.test.ts apps/web/src/lib/teamPresetLaunch.test.ts apps/web/src/components/AppRouteModal.browser.test.tsx apps/web/src/components/chat/useComposerSelection.browser.test.tsx apps/web/src/components/chat/ComposerPermissionsSection.browser.test.tsx apps/server/src/benchmarks/BenchmarkLab.test.ts apps/server/src/benchmarks/BenchmarkLab.logic.test.ts apps/server/src/mcp/OrchestratorMcpService.test.ts`: 9 test files, 99 tests passed covering structured resolver diagnostics, team preset launch helpers, modal close guard, composer profile selection, composer permissions, Benchmark Lab, and MCP orchestration.
- [passed] execution-profile-polish-i18n-check, `vp run i18n:check`: Catalogs match source in apps/web, apps/mobile, and apps/desktop after adding 21 localized execution-profile and team-preset diagnostic keys to all 11 web catalogs.
- [passed] execution-profile-polish-knip-check, `vp run knip:check`: No unused files, exports, or dependencies reported.
- [passed] execution-profile-polish-web-build, `vp run --filter @t3tools/web build`: Built 8186 modules successfully with React Compiler.
- [passed] execution-profile-polish-web-qa, `Isolated dev-state browser QA (/settings/execution-profiles, /settings/team-presets, /agents, /benchmarks; 1280 px and 390 px)`: Verified unsaved-edit confirmation on Close/Esc/backdrop/Discard/editor switch/route leave, localized resolver and managed-policy diagnostics, blocked launch for a team above the managed runtime-mode ceiling, preserved started-member progress across partial launches and preset switches, resolved profile names in Benchmark Lab run details, and no horizontal overflow at 390 px.
- [passed] execution-profile-polish-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, i18n, Astro, React Compiler, and 6 affected test files passed with no failures. Unused patch checking was skipped because no dependency files changed.
- [not-run] execution-profile-polish-paid-provider, `Paid DeepSeek/ACP provider, desktop QA, and paid evals/mcp-tool-use`: Not exercised. QA used isolated dev state and the free Replay provider; desktop was not separately tested and mobile remains out of scope by explicit user instruction.
- [passed] nexus-final-static-check, `vp run check`: Format passed for 9348 files; Astro check passed (43 files, 0 errors/warnings/hints); effect-tsgo check passed for 8881 files with no warnings, lint errors, or type errors.
- [passed] nexus-final-wire-benchmark, `vp run report:wire run --only server --out C:\Users\woneshot\AppData\Local\Temp\nexus-final-wire.json`: Server wire-transfer ceilings passed: Remote 250.6 KiB composite (226.0 KiB RX / 24.5 KiB TX) / 3.73 MiB decoded; Uncompressed 3.75 MiB (3.69 MiB RX / 62.3 KiB TX) / 3.74 MiB decoded.
- [passed] nexus-final-integration-qa, `Isolated browser integration QA across NEXUS routes (1280 px and 390 px)`: Verified Home, Agents, Execution, Telemetry, Intelligence, Benchmark Lab, Coordination, execution profiles, and team presets with real persisted runs. Execution showed 4 completed sessions and the team group; Telemetry showed 4 runs, 130K input, 29.9K cached, and 63 output tokens; Coordination showed 3 clean worktrees; no horizontal overflow at 390 px and no server trace errors.
- [passed] paid-deepseek-nexus-integration, `Paid DeepSeek integration QA (provider codex → opencode-go, model deepseek-v4.1-flash)`: Used an isolated QA state and isolated Codex-home without writing live userdata or live .codex-opencode. Four real calls completed: single execution profile replied PAID_OK in 4.1s; two-member team replied TEAM_OK in 3.3–3.6s in separate worktrees; Benchmark Lab completed Passed 1/1 in 9.8s with 32.5K input / 16 output and 'NEXUS paid verification passed'. Total observed usage was 130K input / 63 output tokens (~$0.03 at saved opencode_go rates after alias).
- [passed] paid-deepseek-usage-pricing, `Usage custom model price alias deepseek-v4.1-flash → opencode_go/deepseek-v4.1-flash`: The saved LiteLLM table has no bare deepseek-v4.1-flash rate, so Benchmark Lab reported cost unknown until mapped. Adding the alias in Usage custom model prices repriced all 4 existing sessions to $0.03 with 100% coverage and no additional model calls; future benchmark runs will use it, while the already completed attempt remains unknown.
- [not-run] paid-deepseek-limits, `Desktop QA and paid evals/mcp-tool-use`: Not exercised. Paid validation was limited to four short DeepSeek calls in an isolated QA state; desktop was not separately tested, paid evals require API keys, and mobile remains out of scope by explicit user instruction.
- [passed] nexus-mobile-scope-audit, `git history audit for apps/mobile and apps/mobile-nitro across c8f22a77^..HEAD`: No files under apps/mobile or apps/mobile-nitro changed in the NEXUS commit range and no mobile feature was implemented. Mobile is outside scope; mentions in notes and commit 06d1ddb1 refer only to out-of-scope statements and responsive web QA at mobile viewport widths.
- [passed] nexus-desktop-qa, `Isolated Electron desktop QA (T3 Code (Dev) 44.10.1, win32, CDP 9223)`: Verified Home, Agents, Execution, Telemetry, Coordination, Intelligence, Benchmark Lab, execution-profile and team-preset settings, paid thread, and benchmark thread in the real Electron renderer. Windows 1100x780, 520x720, and 402x600 (minimum width 400 px) had zero horizontal overflow across pages and settings dialogs; consoleErrors and pageErrors were empty, and server trace showed no runtime errors. Only environment warnings were pwsh.exe ENOENT shell probes and a pre-existing legend-list recycleItems console warning.
- [passed] paid-deepseek-desktop-smoke, `Paid DeepSeek desktop composer smoke (Electron, codex → opencode-go / deepseek-v4.1-flash, Supervised, Custom, Low)`: Fifth real paid call was sent from the Electron composer in isolated C:\Users\woneshot\.t3\nexus-paid-qa and replied DESKTOP_OK after 5.1s (196 uncached input, 32,256 cached input, 6 output, 1 reasoning token). Completion streamed and persisted in the desktop renderer with no console or page errors.
- [passed] paid-deepseek-usage-after-desktop, `Usage summary and telemetry after fifth paid DeepSeek call`: 5 billed records across 4 sessions: 162,767 total input tokens (100,656 uncached + 62,111 cached), 69 output tokens (47 reasoning), estimated $0.030652266 (Usage UI rounds to $0.03) with 100% pricing coverage and 0 unpriced records; cache savings $0.018260634. Live userdata and live .codex-opencode were not written.
- [passed] nexus-targeted-tests, `vp test run apps/server/src/processRunner.test.ts apps/server/src/benchmarks/BenchmarkLab.test.ts apps/server/src/benchmarks/BenchmarkLab.logic.test.ts`: 3 test files passed: 16 tests passed and 5 Linux-only tests skipped; includes a regression test that ProcessRunner.runInShell passes a complete shell script with quoted arguments to the shell instead of quoting argv. apps/web/src/components/execution/executionGraphView.test.ts also passed (3 tests).
- [passed] nexus-code-changed-checks, `vp run check:changed HEAD --compact`: Against aa393b7aa5eb with 10 changed files: format, check, Knip, GraphQL, i18n, 4 affected test files, and React Compiler passed with no failures; unused patch checking was skipped because no dependency files changed.
- [passed] nexus-web-build, `vp run --filter @t3tools/web build`: Built 8186 modules successfully with React Compiler after the timing, group-label, Home-note, and benchmark-runner fixes.
- [passed] nexus-i18n-check, `vp run i18n:check`: Catalogs match source in apps/web, apps/mobile, and apps/desktop; the UI changes reused existing Active, Total, and more-sessions copy.
- [passed] nexus-knip-check, `vp run knip:check`: No unused files, exports, or dependencies reported.
- [partial] nexus-docs-guide-check, `vp run --filter @t3tools/docs check`: Added docs/user/nexus.md and indexed it in docs/user/README.md and docs/README.md; vp fmt --check passed for all three docs. Blume validation reports one pre-existing broken link at docs/user/custom-frontends.md:34 (../operations/00_development.md); the new guide adds no broken links.
- [passed] nexus-desktop-timing-ui-qa, `Electron desktop UI QA after timing and group-label fixes`: Before the fix, Execution and Telemetry showed 1h-old runs as Requested just now because Date.parse treated the UTC minute string as local time. After the fix, recent runs show 49m ago and 1h ago; team headers read Active 0 · Total 2 instead of unexplained 0/2; Home with 8 sessions shows 6 rows plus More sessions are available in the sidebar. No console or page errors.
- [passed] nexus-desktop-benchmark-windows-qa, `Paid DeepSeek Benchmark Lab file verification in Electron desktop (Windows)`: Created Audit Implementer (full-access) and a file task that creates result.txt with AUDIT_BENCH_OK. The first attempt completed the agent work correctly (result.txt existed with exact content) but verification failed because cmd.exe /d /s /c mangled the quoted node -e command; it recorded 131,867 input (125,064 cached), 654 output, and $0.003576084. After adding ProcessRunner.runInShell and rerunning the same suite, the attempt passed 1/1 with verification output 'verified result.txt', 133,875 input (103,936 cached), 631 output (67 reasoning), $0.010362516, 15.3s duration, and 3.5s queue wait. UI showed Passed 1/1, Cost $0.0104, and the worktree file matched.
- [passed] nexus-desktop-team-launch-qa, `Paid DeepSeek team launch from Electron Agents (DeepSeek Paid Team, 2 members)`: Selected Reply With Exact PAID_OK on main, launched a two-member team with prompt 'Do not use tools or modify files. Reply with exactly: AUDIT_TEAM_OK'. Both members were Ready, both new worktree threads completed in ~10s, and both assistant messages were exactly AUDIT_TEAM_OK on separate branches (t3/audit-team-ok-1 and t3/audit-team-ok). Usage: 32,661 + 32,916 input (4,608 cached each), 24 + 15 output, and no console or page errors.
- [passed] nexus-desktop-intelligence-qa, `Project Intelligence initialize, external-change, refresh, and context-pack QA in Electron desktop`: Initialize memory created 11 .ai files plus the marked AGENTS.md section; UI showed Fresh and 11/11. Appending a marker to README.md and remounting Intelligence showed External changes; Refresh updated memory, listed README.md +2/-0 plus AGENTS.md as uncommitted, and restored Fresh. Reverting README and refreshing returned to 1 changed file. Quick, Task-specific, Architecture, Full, and Emergency context packs produced distinct content and included the task text in Task-specific mode.
- [passed] nexus-desktop-coordination-qa, `Git Coordination dirty-file and branch-change QA in Electron desktop`: An untracked file raised Dirty worktrees to 1 after Refresh with a changed-file badge; removing it and refreshing returned to 0. Changing the checkout to audit/mismatch triggered WorktreeBranchSync, updated thread metadata to the real branch through an orchestration event, and avoided a false mismatch warning; switching back restored t3/paid-qa-smoke. Final data showed 7 worktrees and 2 dirty benchmark worktrees containing result.txt.
- [passed] nexus-desktop-settings-qa, `Execution profile, Composer picker, and unsaved settings guard QA in Electron desktop`: Created and saved Audit Implementer with Low reasoning and Full access; settings.json persisted the profile. Composer picker changed a draft from Custom to Audit Implementer with DeepSeek V4.1 Flash 1214 and Full access, then reset to Custom. Unsaved profile edits prompted Leave without saving?; Cancel preserved the draft and Confirm closed without changing settings.json. Team preset unsaved edits preserved on Cancel, reset on Discard, and closed without changing settings.json.
- [passed] nexus-desktop-final-routes-qa, `Final Electron desktop route audit at desktop and compact widths`: With final QA data: Home showed 8 recent sessions (6 rows plus sidebar note); Agents 8 parallel sessions; Execution 2 team groups and 9 completed runs; Telemetry 9 runs / 9 completed, 494K input, 300K cached, 1.39K output, 396 reasoning; Coordination 7 worktrees / 2 dirty; Intelligence Fresh; Benchmark Lab Passed 1/1 / $0.0104; Usage 8 sessions / 495K processed tokens / $0.06. Zero horizontal overflow at approximate widths 1110, 520, and 403 px; consoleErrors and pageErrors were empty; the last 1500 server trace lines had no runtime errors.
- [passed] nexus-desktop-paid-total, `Cumulative paid DeepSeek audit in isolated nexus-paid-qa`: Four additional real DeepSeek calls (two team members and two benchmark attempts) brought the isolated QA aggregate to 9 completed provider turns across 8 sessions: 494,086 input (300,327 cached + 193,759 uncached), 1,393 output (396 reasoning), estimated $0.061601262 (Usage UI rounds to $0.06), all priced with 0 unpriced records. Live C:\Users\woneshot\.t3\userdata and live .codex-opencode were not written.
- [passed] nexus-desktop-session-cleanup, `Cleanup after Electron desktop QA`: Stopped the dev desktop session with Ctrl+C and confirmed listening ports 13903, 5863, and 9223 were free. The QA threads, worktrees, and paid usage remain only in C:\Users\woneshot\.t3\nexus-paid-qa.

## Decisions to preserve unless reviewed

- D-20261221-06 [accepted]: Add ProcessRunner.runInShell to run one complete platform shell script while preserving quoted Windows commands, and use it for Benchmark Lab verification in each attempt worktree. Parse useNowMinute as UTC by appending :00.000Z in Execution, Telemetry, and node details; label team group headers Active N · Total M; and note on Home when more sessions are in the sidebar. (Prevents cmd.exe argv quoting from corrupting benchmark verification commands and prevents UTC minute strings from shifting relative timestamps as local time)
- D-20261221-05 [accepted]: Add typed ExecutionProfileDiagnostic and TeamPresetDiagnostic codes with server-English messages and localized web rendering across all 11 catalogs. Keep settings drafts in the parent, add an AppRouteModal close guard plus router/beforeunload unsaved-settings guard, preserve started team members and the original base branch across partial launches and preset switches, enforce the managed runtime-mode ceiling in profile/team settings and the Agents launch card, and fall back to resolved profile names in Benchmark Lab thread details. (Typed diagnostics keep server messages stable while letting every web surface localize the same reason without parsing prose)
- D-20261221-04 [accepted]: Add environment-scoped read-only gitCoordination.subscribe over persisted non-archived worktree threads, reusing TaskFolders, GitWorkflowService localStatus/upstreamDivergence, and existing visible thread pull-request links. Group by project and normalized worktree path, distinguish ready/missing/not_repository/unavailable states plus task folders, cap snapshots at 20 worktrees, 8 threads and 8 pull requests per worktree, and 40 repository checks, coalesce orchestration events at 750 ms normal and 50 ms urgent priority, dedupe by content fingerprint, and expose /coordination with environment switching, sidebar and command-palette navigation, thread and PR links, and localized copy in all 11 catalogs. (Reuses existing persistence, pull-request projection helpers, task-folder discovery, and Git status services instead of building a second source-control model)
- D-20261221-03 [accepted]: Add environment-scoped Benchmark Lab as contracts plus a SQLite-backed Effect service, migration 136, WebSocket RPCs, and a /benchmarks web UI. Suites allow up to 24 per project, 6 tasks, 4 variants, and 5 repeats; variants target execution profiles or team presets; tasks use command or manual verification. Runs pin the resolved base commit, execute attempts sequentially with one worktree thread per member, enforce 24 attempts / 40 threads per run and one active run per environment, and recover interrupted runs without rewriting completed attempts. Verification requires orchestration operate plus terminal operate scopes; usage sums only turnTokenUsage (excluding dropped prompts and local commands), keeps unknown values null, prices only single-model threads from saved rates/aliases/overrides, and marks a team attempt passed when any completed member verifies. (Benchmarks real orchestration, worktree, provider-resolution, verification, and usage paths instead of simulated scores)
- D-20261221-02 [accepted]: Expose t3_project_intelligence_inspect, t3_project_intelligence_context_pack, and t3_project_intelligence_refresh in a dedicated MCP toolkit. Keep inspect and context-pack read-only and forwardable through environmentId; inspect returns a compact summary with file contents omitted and counts instead of full memory arrays, while context-pack defaults to quick mode. Gate refresh as an explicit writesEnvironment operation that requires full-access/default caller or full-access client, refuses read-only and fenced linked callers, and serializes refreshes in ProjectIntelligence so atomic writes cannot mix generations. (Agents can read and maintain portable .ai memory without opening a second storage path)
- D-20261221-01 [accepted]: Add executionOverview.subscribe over persisted orchestration v2 projections with split includeGraph/includeTelemetry snapshots, bounded graph (160 nodes), active/recent runs (20/12), models (8), and timing sample (1000 runs), coalesced normal (750 ms) and urgent terminal/lifecycle (50 ms) live updates, and content-fingerprint deduplication. Compute token totals from turnTokenUsage only, exclude promptDropped and localCommand model totals, keep otherUsage separate, keep unknown values distinct from zero, and exclude stale active nodes/subagents once their parent run is finished. Expose /execution and /telemetry web views with selected-node thread inspection, environment switching, sidebar and command-palette navigation, and localized copy in all 11 catalogs. (Reuses the existing event-sourced projections, live event stream, and quiet thread projections instead of introducing a second execution store)
- D-20261216-07 [accepted]: Store environment-scoped teamPresets in ServerSettings; each member references an execution profile by id and may add a name and instructions. Resolve each member through the shared execution-profile resolver, expose team presets in settings, the Agents launch card, orchestrator_capabilities, and create_threads, and persist a compact team launch roster marker in the first created thread so accepted MCP launches can replay idempotently even after presets or profiles change. (Reuses execution profiles and live provider/model resolution instead of duplicating routing rules)
- D-20261216-06 [accepted]: Reject catalog values where literal question marks outnumber letters in i18n-check, and keep every locale catalog as valid UTF-8 translations. (Prevents corrupted UI text from passing key-parity checks)
- D-20261216-05 [accepted]: Store defaultExecutionProfileId in environment ServerSettings, clear dangling references during normalization, seed new and reusable empty web drafts from the resolved default profile, and reconcile selected drafts whenever profile settings or provider catalogs change. (Keeps the default profile portable across providers and model catalogs)
- D-20261216-04 [accepted]: Store editable profiles environment-locally in ServerSettings.executionProfiles and resolve them against live advertised provider capabilities at launch, dispatch, and delegation. Persist the concrete resolved model, runtime/interaction modes, and role instructions; expose profile editing and composer selection in web UI while keeping provider details behind the shared resolver. (Keeps profiles portable across providers and model catalogs)
- D-20261216-03 [accepted]: Keep the provider-agnostic execution architecture internally, specialize the NEXUS Home, Agents, and Intelligence surfaces around real orchestration state, and avoid decorative or simulated controls. (Reuses tested orchestration and provider infrastructure)
- D-20261216-02 [accepted]: Exclude .ai paths from the Git working-tree snapshot and fingerprint, and verify Project Intelligence memory integrity with per-file SHA-256 hashes in .ai/MANIFEST.json. (Prevents a refresh from invalidating its own manifest)

## Run and test

- Use the package scripts above; confirm them with the repository's existing tooling before running.

## Repository state policy

- Do not claim unverified checks passed.
- Treat ACTIVE_WORK.json as advisory and detect external file changes before editing.
- Update DECISIONS.jsonl for durable architectural choices and HANDOFF.md before stopping.

<!-- t3:project-intelligence:end -->
