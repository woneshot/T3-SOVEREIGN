# T3 Code Architecture Notes

## Ownership boundaries

- `apps/server`: owns provider processes, terminals, Git, checkpoints, durable state, and project files. Entry points include `apps/server/src/bin.ts`, WebSocket RPC in `apps/server/src/ws.ts`, and runtime composition in `apps/server/src/orchestration-v2/runtimeLayer.ts`.
- `packages/client-runtime`: shared connection, entity, and domain state for web and mobile clients. See `docs/internals/09_connection-runtime.md`.
- `packages/contracts`: typed wire schemas and RPC groups. New RPCs are declared in `packages/contracts/src/rpc.ts` and domain modules, then authorized in `apps/server/src/auth/RpcAuthorization.ts`.
- `apps/web`: React and Vite UI. Desktop wraps the web client; mobile clients live in `apps/mobile` and `apps/mobile-nitro`.
- `packages/provider-*`: provider protocol adapters. Orchestration reads capabilities instead of branching on provider names.

## Durable execution model

- Orchestration is event-sourced. `apps/server/src/orchestration-v2/Orchestrator.ts` decides events; `EventSink.ts` commits events, projections, command receipts, and outbox effects in one transaction; `EffectWorker.ts` runs side effects after commit.
- External I/O belongs in services, not command decisions or database transactions.
- Checkpoints use hidden Git refs. Rollback coordinates workspace state with the provider conversation.
- Thread settlement is server-owned and persisted; clients render persisted settlement state rather than local clocks.

## Project Intelligence

- `apps/server/src/intelligence/ProjectIntelligence.ts`: filesystem, Git, and session snapshots; atomic writes; manifest creation; refresh and context packs.
- `apps/server/src/intelligence/ProjectIntelligence.logic.ts`: deterministic parsing, marker-preserving merges, rendering, freshness evaluation, and context pack composition.
- `.ai/` is canonical portable project memory. `.ai/MANIFEST.json` records per-file SHA-256 hashes and a Git fingerprint that excludes `.ai` so a refresh does not invalidate itself.
- `AGENTS.md` updates are restricted to the marked Project Intelligence section so existing instructions survive.
- RPCs: `projectIntelligence.inspect`, `projectIntelligence.refresh`, and `projectIntelligence.contextPack` in `packages/contracts/src/rpc.ts`. Client atoms live in `apps/web/src/state/intelligence.ts`; UI lives in `apps/web/src/components/intelligence/IntelligencePage.tsx`.
- MCP: `apps/server/src/mcp/toolkits/projectIntelligence/tools.ts` and `handlers.ts` expose read-only `t3_project_intelligence_inspect` and `t3_project_intelligence_context_pack` plus explicit destructive `t3_project_intelligence_refresh`. All accept the linked-environment target; inspect returns compact summaries without file contents, context-pack defaults to quick mode, and refresh requires full-access/default caller or full-access client, refuses read-only and fenced linked callers, and is serialized in `ProjectIntelligence.refresh` so atomic writes cannot mix generations. `CLAUDE_READ_ONLY_T3_MCP_ALLOWED_TOOLS` includes only the two read-only tools.

## Execution profiles

- `packages/contracts/src/executionProfiles.ts`: profile schema, limits, and built-in defaults stored in `ServerSettings.executionProfiles` (environment-scoped, not project overrides).
- `packages/shared/src/executionProfiles.ts`: resolves profiles only against advertised provider/model options. It maps reasoning preferences to real descriptor choices, omits provider-owned mode options, steps unsupported runtime modes down with warnings, formats the `<execution_profile>` instruction block, and skips native slash commands.
- `packages/shared/src/executionProfiles.ts` also returns typed `ExecutionProfileDiagnostic` codes with stable English messages; `apps/web/src/components/executionProfileDiagnostics.ts` localizes those codes across all 11 web catalogs.
- `apps/server/src/executionProfiles/resolveStoredExecutionProfile.ts` and `apps/server/src/ws.ts`: resolve profiles authoritatively for thread launches and message dispatch, rechecking missing workspace model snapshots when needed. MCP delegation and thread-launch tools share the same resolution path.
- `apps/web/src/components/settings/ExecutionProfilesSettings.tsx`, `apps/web/src/components/chat/ComposerProfilePicker.tsx`, `apps/web/src/lib/executionProfileDraft.ts`, and `apps/web/src/lib/seedDraftModelSelection.ts`: manage, default, and select profiles. `ServerSettings.defaultExecutionProfileId` seeds new and reusable empty drafts, selected drafts reconcile after profile or provider changes, and manual model, runtime, or trait changes clear the profile marker.

## Team presets

- `packages/contracts/src/teamPresets.ts`: team preset schemas, limits (16 presets, 6 members), built-in DeepSeek Core Team / DeepSeek Review Board, and `ServerSettings.teamPresets`.
- `packages/shared/src/teamPresets.ts`: resolves each member through the shared execution-profile resolver, formats `<team_member>` prompt blocks, merges `team-member` message context, and round-trips the compact `team-launch` roster marker used for idempotent MCP retries. Native slash commands skip injected instructions.
- `apps/server/src/mcp/OrchestratorMcpService.ts`: advertises resolved team presets in `orchestrator_capabilities`; `create_threads` expands `teamPresetId` + `prompt` into one thread per member, rechecks stale workspace snapshots for pending members only, and replays accepted creations from committed threads without re-resolving profiles when the creation receipt and prompt message already exist.
- `apps/web/src/components/settings/TeamPresetsSettings.tsx`, `apps/web/src/components/agents/TeamPresetLaunchCard.tsx`, and `apps/web/src/components/agents/useTeamPresetLaunch.ts`: edit rosters, launch ready teams with worktree preparation, keep partial-retry progress and the original thread group, and attach `team-member` context to each launched message.
- Team preset diagnostics prefix member names, keep drafts in parent settings state behind the unsaved guard, preserve started members and the original base branch in partial launch progress, and block launch when a pending member exceeds the managed runtime-mode ceiling.

## Settings draft and managed-policy guards

- `apps/web/src/components/appRouteModalCloseGuard.ts` lets route-modal content veto Close, Esc, and backdrop dismissal through a ref-based context; `AppRouteModal` cancels Base UI dismissal until the guard resolves.
- `apps/web/src/components/settings/useUnsavedSettingsGuard.ts` combines that guard with router blocking and `beforeunload`. Execution-profile and team-preset settings keep drafts in parent state so editor switches and re-renders preserve edits until Discard, Save, or confirmed leave.
- The managed runtime-mode ceiling is enforced in the profile editor and team settings/launch card: modes above the ceiling stay listed as disabled with the policy reason, profiles above the ceiling cannot be saved, and teams with a pending member above the ceiling render unavailable and cannot launch. The server Orchestrator remains authoritative.

## Live execution overview and telemetry

- `packages/contracts/src/executionOverview.ts` and `packages/contracts/src/rpc.ts`: define `executionOverview.subscribe` with split `includeGraph`/`includeTelemetry` snapshots, compact graph nodes, run/workflow/token/timing summaries, and caps of 160 graph nodes, 20 active runs, 12 recent runs, 8 models, and 1000 timing samples.
- `apps/server/src/executionOverview/ExecutionOverview.ts` and `ExecutionOverview.logic.ts`: build the graph from persisted orchestration v2 threads, runs, subagents, and workflow runs, and aggregate telemetry from persisted runs, provider turns, execution nodes, subagents, and workflow runs. Timing excludes rolled-back runs; token totals use only `turnTokenUsage`, exclude dropped prompts and local-command model totals, keep `otherUsage` separate, and preserve unknown-versus-zero distinctions. Stale active nodes/subagents are filtered once their parent run is terminal.
- Live delivery subscribes after the initial snapshot sequence, coalesces normal updates for 750 ms and terminal/lifecycle updates for 50 ms, includes `workflows.watch` for telemetry, filters graph-only subscriptions away from provider-turn and node events, and suppresses unchanged snapshots by content fingerprint.
- `packages/client-runtime/src/state/server.ts` exposes the environment-scoped `executionOverview` subscription atom. `apps/web/src/components/execution/ExecutionPage.tsx` and `TelemetryPage.tsx` render `/execution` and `/telemetry`, pause subscriptions while the tab is hidden, inspect selected nodes through existing quiet thread projections, and are reachable from the sidebar and command palette.

## Benchmark Lab

- `packages/contracts/src/benchmarks.ts`: benchmark suite/task/variant/run/attempt schemas, limits (24 suites, 6 tasks, 4 variants, 5 repeats, 24 attempts, 40 threads, 12 snapshot runs), and RPC payloads.
- `apps/server/src/persistence/Migrations/136_BenchmarkLab.ts` and `apps/server/src/benchmarks/BenchmarkLab.ts`: SQLite-backed Effect service with one active run per environment, sequential attempts, per-member worktree threads, command/manual verification, live snapshot pubsub with monotonic revisions and fingerprint dedupe, and startup recovery that settles only active attempts.
- `apps/server/src/benchmarks/BenchmarkLab.logic.ts`: pure planning, deterministic thread IDs, `turnTokenUsage`-only aggregation (excluding dropped prompts and local commands, keeping `otherUsage` separate and unknowns null), pricing totals, timing, attempt aggregation, and cancellation/recovery settling.
- `apps/server/src/usage/UsageService.ts`: `priceModelUsage` reuses saved rates, model aliases, and price overrides; missing rates remain unknown and no network fetch blocks a run.
- Benchmark pricing uses explicit `usageModelAliases` and `usagePriceOverrides` over the saved LiteLLM table before reporting unknown. Custom Codex upstreams such as `opencode-go` need an alias (for example `deepseek-v4.1-flash` → `opencode_go/deepseek-v4.1-flash`) or the attempt stays unpriced.
- `apps/web/src/components/benchmarks/` and `apps/web/src/state/benchmarks.ts`: `/benchmarks` renders the suite editor, resolved variant preview, run controls, attempt/thread details, verification output, and manual review controls while keeping the page mounted when the tab is hidden to preserve unsaved edits.
- `apps/web/src/components/benchmarks/BenchmarkRunDetail.tsx` resolves thread display names from variant member profile names before falling back to raw execution profile ids.

## Git coordination

- `packages/contracts/src/gitCoordination.ts`: read-only coordination snapshot schemas, attention reasons, worktree/repository/thread/pull-request states, and bounds of 20 worktrees, 8 threads and 8 pull requests per worktree, plus 40 repository checks across the snapshot.
- `apps/server/src/git/GitCoordination.ts` and `GitCoordination.logic.ts`: aggregate persisted non-archived worktree threads, excluding deleted, archived, subagent, side-chat, and workflow-step sessions. Reuse visible thread pull-request helpers, `TaskFolders.find`, `FileSystem.exists`, and `GitWorkflowService.localStatus`/`upstreamDivergence`; group by project and normalized worktree path, detect task folders, distinguish `ready`/`missing`/`not_repository`/`unavailable`, and keep unknown upstream distinct from synced or clean.
- Live delivery emits the initial snapshot, tails orchestration application events, coalesces normal updates for 750 ms and urgent updates for 50 ms, and suppresses unchanged snapshots by content fingerprint. Orchestration events trigger updates; local file changes without events appear on manual Refresh, which re-reads Git status. No new persistence or background polling is introduced.
- `gitCoordination.subscribe` is declared in `packages/contracts/src/rpc.ts`, requires `AuthOrchestrationReadScope`, and is exposed as `serverEnvironment.gitCoordination` (`idleTtlMs: 0`) in `packages/client-runtime/src/state/server.ts`. `/coordination` (`apps/web/src/components/coordination/`) pauses live subscriptions while hidden, links threads and PRs to their existing routes, and is reachable from the sidebar and command palette.

## UI platform rules

- Web UI primitives live in `apps/web/src/components/ui` and own their visual treatment.
- NEXUS surfaces use compact, information-dense workspace layouts. The Agents workbench is `apps/web/src/components/agents/AgentsPage.tsx`.
- Browser tests and test-writing rules are documented in `docs/internals/15_testing.md`; iterate with targeted tests and `vp run check:changed`.
- `scripts/i18n-check.ts` checks generated catalogs for key parity and rejects values where literal question marks outnumber letters, guarding against non-UTF-8 translation updates.

The generated repository baseline follows. A Project Intelligence refresh updates only the marked block below.

<!-- t3:project-intelligence:begin -->

# Architecture Baseline

> Generated by T3 Code Project Intelligence at 2026-12-21T18:09:26.935Z.
> This baseline only states observable repository structure. Confirm module ownership in code before relying on it.

## Observable structure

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

## Detected stacks

- TypeScript
- pnpm

## Entry points and manifests

- `package.json`
- `pnpm-workspace.yaml`
- `tsconfig.base.json`
- `vite.config.ts`
- `README.md`
- `AGENTS.md`
- `t3.json`

## Key interfaces and constraints

- Read the repository's existing architecture documentation and `AGENTS.md` for human-authored constraints.
- Record durable interface boundaries and invariants in `.ai/DECISIONS.jsonl` with file references.

## Recorded decisions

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

## Known validation state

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

<!-- t3:project-intelligence:end -->
