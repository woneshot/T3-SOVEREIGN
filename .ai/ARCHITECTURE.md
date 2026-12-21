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

## Execution profiles

- `packages/contracts/src/executionProfiles.ts`: profile schema, limits, and built-in defaults stored in `ServerSettings.executionProfiles` (environment-scoped, not project overrides).
- `packages/shared/src/executionProfiles.ts`: resolves profiles only against advertised provider/model options. It maps reasoning preferences to real descriptor choices, omits provider-owned mode options, steps unsupported runtime modes down with warnings, formats the `<execution_profile>` instruction block, and skips native slash commands.
- `apps/server/src/executionProfiles/resolveStoredExecutionProfile.ts` and `apps/server/src/ws.ts`: resolve profiles authoritatively for thread launches and message dispatch, rechecking missing workspace model snapshots when needed. MCP delegation and thread-launch tools share the same resolution path.
- `apps/web/src/components/settings/ExecutionProfilesSettings.tsx`, `apps/web/src/components/chat/ComposerProfilePicker.tsx`, `apps/web/src/lib/executionProfileDraft.ts`, and `apps/web/src/lib/seedDraftModelSelection.ts`: manage, default, and select profiles. `ServerSettings.defaultExecutionProfileId` seeds new and reusable empty drafts, selected drafts reconcile after profile or provider changes, and manual model, runtime, or trait changes clear the profile marker.

## Team presets

- `packages/contracts/src/teamPresets.ts`: team preset schemas, limits (16 presets, 6 members), built-in DeepSeek Core Team / DeepSeek Review Board, and `ServerSettings.teamPresets`.
- `packages/shared/src/teamPresets.ts`: resolves each member through the shared execution-profile resolver, formats `<team_member>` prompt blocks, merges `team-member` message context, and round-trips the compact `team-launch` roster marker used for idempotent MCP retries. Native slash commands skip injected instructions.
- `apps/server/src/mcp/OrchestratorMcpService.ts`: advertises resolved team presets in `orchestrator_capabilities`; `create_threads` expands `teamPresetId` + `prompt` into one thread per member, rechecks stale workspace snapshots for pending members only, and replays accepted creations from committed threads without re-resolving profiles when the creation receipt and prompt message already exist.
- `apps/web/src/components/settings/TeamPresetsSettings.tsx`, `apps/web/src/components/agents/TeamPresetLaunchCard.tsx`, and `apps/web/src/components/agents/useTeamPresetLaunch.ts`: edit rosters, launch ready teams with worktree preparation, keep partial-retry progress and the original thread group, and attach `team-member` context to each launched message.

## Live execution overview and telemetry

- `packages/contracts/src/executionOverview.ts` and `packages/contracts/src/rpc.ts`: define `executionOverview.subscribe` with split `includeGraph`/`includeTelemetry` snapshots, compact graph nodes, run/workflow/token/timing summaries, and caps of 160 graph nodes, 20 active runs, 12 recent runs, 8 models, and 1000 timing samples.
- `apps/server/src/executionOverview/ExecutionOverview.ts` and `ExecutionOverview.logic.ts`: build the graph from persisted orchestration v2 threads, runs, subagents, and workflow runs, and aggregate telemetry from persisted runs, provider turns, execution nodes, subagents, and workflow runs. Timing excludes rolled-back runs; token totals use only `turnTokenUsage`, exclude dropped prompts and local-command model totals, keep `otherUsage` separate, and preserve unknown-versus-zero distinctions. Stale active nodes/subagents are filtered once their parent run is terminal.
- Live delivery subscribes after the initial snapshot sequence, coalesces normal updates for 750 ms and terminal/lifecycle updates for 50 ms, includes `workflows.watch` for telemetry, filters graph-only subscriptions away from provider-turn and node events, and suppresses unchanged snapshots by content fingerprint.
- `packages/client-runtime/src/state/server.ts` exposes the environment-scoped `executionOverview` subscription atom. `apps/web/src/components/execution/ExecutionPage.tsx` and `TelemetryPage.tsx` render `/execution` and `/telemetry`, pause subscriptions while the tab is hidden, inspect selected nodes through existing quiet thread projections, and are reachable from the sidebar and command palette.

## UI platform rules

- Web UI primitives live in `apps/web/src/components/ui` and own their visual treatment.
- NEXUS surfaces use compact, information-dense workspace layouts. The Agents workbench is `apps/web/src/components/agents/AgentsPage.tsx`.
- Browser tests and test-writing rules are documented in `docs/internals/15_testing.md`; iterate with targeted tests and `vp run check:changed`.
- `scripts/i18n-check.ts` checks generated catalogs for key parity and rejects values where literal question marks outnumber letters, guarding against non-UTF-8 translation updates.

The generated repository baseline follows. A Project Intelligence refresh updates only the marked block below.

<!-- t3:project-intelligence:begin -->

# Architecture Baseline

> Generated by T3 Code Project Intelligence at 2026-12-21T11:18:43.342Z.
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

- D-20261221-01 [accepted]: Add executionOverview.subscribe over persisted orchestration v2 projections with split graph/telemetry snapshots, bounded caps, coalesced live updates (750 ms normal / 50 ms urgent), fingerprint deduplication, turnTokenUsage-only totals with local/dropped/other separation, and stale active-node/subagent filtering; expose /execution and /telemetry web views. (Reuses orchestration projections/events and keeps payloads and unknown metrics honest)
- D-20261216-07 [accepted]: Store environment-scoped teamPresets in ServerSettings; each member references an execution profile by id and may add a name and instructions. Resolve each member through the shared execution-profile resolver, expose team presets in settings, the Agents launch card, orchestrator_capabilities, and create_threads, and persist a compact team launch roster marker in the first created thread so accepted MCP launches can replay idempotently even after presets or profiles change. (Reuses execution profiles and live provider resolution instead of duplicating routing rules)
- D-20261216-06 [accepted]: Reject catalog values where literal question marks outnumber letters in i18n-check, and keep every locale catalog as valid UTF-8 translations. (Prevents corrupted UI text from passing key-parity checks)
- D-20261216-05 [accepted]: Store defaultExecutionProfileId in environment ServerSettings, clear dangling references during normalization, seed new and reusable empty web drafts from the resolved default profile, and reconcile selected drafts whenever profile settings or provider catalogs change. (Keeps the default profile portable across providers and model catalogs)
- D-20261216-04 [accepted]: Store editable profiles environment-locally in ServerSettings.executionProfiles and resolve them against live advertised provider capabilities at launch, dispatch, and delegation. Persist the concrete resolved model, runtime/interaction modes, and role instructions; expose profile editing and composer selection in web UI while keeping provider details behind the shared resolver. (Keeps profiles portable across providers and model catalogs)
- D-20261216-03 [accepted]: Keep the provider-agnostic execution architecture internally, specialize the NEXUS Home, Agents, and Intelligence surfaces around real orchestration state, and avoid decorative or simulated controls. (Reuses tested orchestration and provider infrastructure)
- D-20261216-02 [accepted]: Exclude .ai paths from the Git working-tree snapshot and fingerprint, and verify Project Intelligence memory integrity with per-file SHA-256 hashes in .ai/MANIFEST.json. (Prevents a refresh from invalidating its own manifest)
- D-20261216-01 [accepted]: Store portable Project Intelligence memory under .ai/ in each project root, update AGENTS.md only inside marked Project Intelligence markers, and keep private runtime state outside Git. (Both environments can read plain project files)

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
- [passed] team-preset-tests, `vp test run` on 14 files: 189 tests passed covering contracts, resolver, MCP create_threads replay, environment handlers, telemetry, launch logic, and settings navigation.
- [passed] team-preset-persistence, `vp test run apps/server/src/serverSettings.test.ts -t "persists team preset updates and deletions"`: Team presets persist to and clear from settings.json.
- [partial] team-preset-changed-checks, `vp run check:changed 86db2b1f --compact`: Format, check, Knip, GraphQL, Astro, i18n, and React Compiler passed. Only two pre-existing Windows symlink EPERM tests failed; unused patch checking failed on the existing Node 24 / apps/docs peer-dependency setup.
- [passed] team-preset-web-build, `vp run --filter @t3tools/web build`: Built 8152 modules successfully.
- [passed] team-preset-web-qa, `Isolated dev-state browser QA at 1280 px and 390 px`: Team presets settings, create/edit/delete/restore, Agents launch card, and responsive layout verified; partial-retry prompt edit preserved started members in an ephemeral browser test.
- [not-run] team-preset-mcp-evals, `evals/mcp-tool-use`: No API keys are present (.env absent). The MCP schema budget test covers the new tool schema at 66002 bytes.
- [passed] execution-overview-tests, `vp test run` on 6 files: 90 tests passed covering persisted graph/telemetry projections, live completion streaming, fingerprint deduplication, RPC authorization, graph view grouping/capping, command-palette/sidebar logic, and client wire efficiency.
- [passed] execution-overview-browser-tests, `vp test run` on 3 files: 33 tests passed covering sidebar and command-palette navigation.
- [partial] execution-overview-changed-checks, `vp run check:changed HEAD --compact`: Format, check, Knip, GraphQL, i18n, Astro, and React Compiler passed. 258 of 259 tests passed; only the pre-existing Windows symlink EPERM in apps/server/src/ws.test.ts failed; unused patch check was skipped because no dependency files changed.
- [passed] execution-overview-web-build, `vp run --filter @t3tools/web build`: Built 8167 modules successfully with React Compiler.
- [passed] execution-overview-wire-benchmark, `vp run report:wire run --only server`: Remote and Uncompressed wire ceilings passed (250.5 KiB / 3.75 MiB composite); client wire-efficiency tests passed.
- [passed] execution-overview-web-qa, `Isolated dev-state browser QA at 1280 px and 390 px`: Verified /execution and /telemetry, live updates (#662 -> #707 -> #720), selected-node inspection, navigation, hidden-tab pause, and no horizontal overflow at 390 px.
- [not-run] execution-overview-paid-provider, `Paid DeepSeek/ACP run in a live account`: QA used persisted isolated state and free DevReplay; no paid provider or desktop run was performed.

<!-- t3:project-intelligence:end -->
