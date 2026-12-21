# NEXUS workspace

NEXUS is the desktop-oriented workspace layer in this T3 Code fork. It exposes the state T3 Code already has — threads, runs, worktrees, pull requests, provider usage, and `.ai` project memory — as a small set of focused views. Nothing on these screens is a decorative demo: every count and card comes from persisted orchestration state, Git, or provider/Cost data.

NEXUS is implemented in the web and desktop clients. The mobile apps are outside the scope of this fork's NEXUS work.

Русская практическая версия: [NEXUS: практический гайд](./nexus.ru.md).

## Launching the desktop app

Use your installed desktop app for normal work. To run the desktop client from this checkout, run `vp run dev:desktop` from the repository root.

Keep development and QA out of your real `~/.t3/userdata` directory. Use an isolated home and port offset instead:

```powershell
$env:T3CODE_PORT_OFFSET = "130"
node scripts/dev-runner.ts dev:desktop --home-dir C:\Users\you\.t3\nexus-dev-qa --no-seed
```

For automated desktop QA, set `T3CODE_DESKTOP_REMOTE_DEBUGGING_PORT` and attach to the Electron window with Playwright over CDP. Stop your own dev runner when the check is finished; do not point it at the live user data directory.

The desktop window can shrink to Electron's minimum width of about 400 px. The main pages reflow without horizontal scrolling; `Execution`, `Telemetry`, and `Coordination` pause their live subscriptions while hidden and reconnect when the tab is visible again.

## What the workspace contains

| Surface           | What it answers                                                                          | Important behavior                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Home**          | What should I do next, and what ran recently?                                            | Starts a session or reusable draft from a project, or with no project when a scratch workspace is available.                                                               |
| **Agents**        | Which sessions are active, and what can I launch in parallel?                            | Shows context usage, subagents, workflow runs, and the team-preset launch card for the selected project.                                                                   |
| **Execution**     | What is running or completed inside each session, subagent, workflow, and team?          | Reads persisted orchestration projections through a bounded live subscription. Selecting a node shows its branch/worktree, context window, run list, nodes, and subagents. |
| **Telemetry**     | How many runs completed, how long they took, and how many tokens were actually reported? | Separates execution status from verification, shows timing samples and token coverage, and keeps unknown values distinct from zero.                                        |
| **Coordination**  | Which worktrees exist, what changed, and what needs attention?                           | Read-only Git overview over persisted worktree sessions. It does not create, delete, or modify worktrees.                                                                  |
| **Intelligence**  | What does this project remember, and what should the next agent read?                    | Reads and maintains portable `.ai/` memory, shows freshness, and builds copyable context packs.                                                                            |
| **Benchmark Lab** | Which execution profile or team performs a concrete task best?                           | Runs tasks from a pinned commit, one worktree thread per member, with command or manual verification and real token/cost accounting where available.                       |

## Core concepts

- **Environment** is the server host running T3 Code. A workspace can show several connected environments.
- **Project** is a folder or repository on an environment. A project can have local-checkout sessions and worktree sessions.
- **Thread / session** is one conversation. A thread can contain several **runs** (one per user turn) and can delegate to subagents or workflows.
- **Worktree** is an isolated checkout and branch for a thread. Team launches and benchmark attempts create worktrees so parallel members do not share a dirty working directory.
- **Execution profile** stores a reusable model, reasoning preference, permissions mode, work mode, role, and instructions. Profiles are resolved against the live provider and model catalog at launch.
- **Team preset** is a named roster of execution profiles. Each member can add its own instructions. A launch creates one thread per member.
- **Benchmark suite** is a set of tasks and variants. A **run** repeats those tasks for each variant; each task/variant/repeat combination is an **attempt**. A team variant creates one thread per member inside the attempt.
- **Project memory** is the `.ai/` directory plus the marked Project Intelligence section in `AGENTS.md`.

## Profiles and team presets

### Execution profiles

Open **Settings → Execution profiles** to inspect, edit, create, or delete profiles.

An execution profile can define:

- **Automatic model** or a concrete provider and model;
- reasoning preference;
- permissions mode — Supervised, Auto-accept edits, Auto, or Full access;
- work mode — Default or Plan;
- role and instructions injected into launches and delegation.

The editor shows the resolved provider/model, reasoning choice, permissions, and work mode before you save. New and reusable empty drafts can use a saved **Default for new threads** profile. If you manually change model, permissions, or traits in the composer, the draft stops claiming that profile so the displayed selection matches what will actually run.

When a managed policy sets a runtime-mode ceiling, modes above the ceiling are disabled and cannot be saved. The same check is applied to team presets and the Agents launch card; the server remains authoritative if a policy changes after a draft was opened.

Settings editors keep drafts in the settings page rather than inside each temporary editor. Closing the modal, pressing Esc, clicking the backdrop, switching profiles or team presets, leaving the route, or unloading the page prompts before losing unsaved changes.

### Team presets

Open **Settings → Team presets** to manage named teams. Each member selects an execution profile and may have own name and instructions.

In **Agents**, select the session that represents the work context, then use **Launch a team**:

1. Pick a ready team preset.
2. Enter a task prompt.
3. Launch the team.

When the selected session has a branch, each teammate starts in its own worktree based on that branch. If there is no branch to branch from, the card falls back to the project workspace and the description changes accordingly. Every member receives its resolved profile instructions and its team-member context.

A team launch fans out the same prompt to independent worktrees. It does not automatically decompose the task, share a working tree, merge branches, or resolve conflicts between members; use an orchestrator profile or explicit follow-up work when integration is required.

If only part of a team starts, the card keeps the already-started member IDs and the original base branch, marks started members with **Started**, changes the action to **Launch remaining**, and retries only members that did not start. Switching to another preset and back restores that progress. Already-started members are not launched twice.

## Reading Execution and Telemetry

### Execution

`Execution` builds a tree from persisted sessions, provider-native workflows and agents, engine workflow runs, and subagents:

- **Team groups** collect sessions launched with the same group ID and name. The group header shows **Active N · Total M**, where Active is the number of active nodes in the group and Total is all nodes in the group.
- Selecting a session opens its details on the right: model, branch, worktree path, context window, node/tool-call counts, runs, and subagents.
- Workflow nodes show workflow progress and link to the workflow run.
- The graph/counts update from orchestration events. While the tab is hidden, the live subscription is paused to avoid unnecessary work.

### Telemetry

`Telemetry` summarizes persisted execution data:

- **Runs**: active, total, completed, failed, rolled back, and active nodes.
- **Run timing**: duration and queue-wait samples, average, P50, and P95. Small samples are called out rather than presented as precise statistics.
- **Token usage**: provider turns, complete/partial/unavailable/unknown counts, local commands, input, cached input, output, reasoning, and other usage.
- **Recent runs** with duration, queue wait, input/output tokens, and links back to their sessions.
- **Provider/model breakdown** for active and failed runs and token totals.

Only reported provider turns contribute to model token totals. Prompt-dropped turns and local command turns are excluded. A missing counter is shown as unknown / not reported, never as zero. Input includes cached tokens; output includes reasoning tokens.

## Coordinating worktrees

`Coordination` is a read-only overview built from persisted non-archived worktree threads, Git status, upstream divergence, task-folder repositories, and existing thread pull-request links.

It shows:

- worktree count, active thread count, dirty worktree count, linked pull-request count, and attention count;
- branch, path, dirty file count and insertion/deletion totals for each worktree;
- upstream ahead/behind information when known;
- missing worktree or repository, branch mismatch, behind upstream, PR conflict, failing checks, and rebase-required attention states;
- linked threads and pull requests.

Clicking a thread opens its existing session route; clicking a pull request opens the pull-request view with the selection carried over. The page updates from thread, run, PR, and branch events. Local file edits do not create an orchestration event, so use **Refresh** after editing files outside an active agent turn.

To make the page useful rather than noisy, snapshots are bounded: at most 20 worktrees, 8 threads and 8 pull requests per worktree, and 40 repository checks. Truncation is surfaced in the UI.

## Project Intelligence

Open `Intelligence` to initialize or inspect `.ai/` memory for the selected project.

### First initialization and refresh

Initialization reads the actual workspace and creates:

- `.ai/START_HERE.md`, `PROJECT_STATE.md`, `ARCHITECTURE.md`, `DECISIONS.jsonl`, `TASKS.json`, `ACTIVE_WORK.json`, `CHANGELOG.jsonl`, `BLOCKERS.json`, `VALIDATION.json`, `HANDOFF.md`;
- `.ai/MANIFEST.json` with SHA-256 hashes for the memory files and a Git fingerprint;
- the marked Project Intelligence section in `AGENTS.md`, preserving user-authored text outside the markers.

Refreshing requires filesystem write permission for the environment. Refresh updates the generated files and manifest from current Git, file, session, and validation data while preserving manual notes outside the generated markers.

### Freshness and previews

The freshness badge tells you whether the stored memory still matches the repository:

- **Fresh**: the manifest and current repository state agree;
- **Stale** or **Needs repair**: a memory file is missing, unreadable, or the manifest is corrupt;
- **External changes**: Git branch, HEAD, or working-tree state changed since the last refresh;
- **Not initialized**: no `.ai/` memory exists yet.

Use a memory-file row to preview its content. `.ai/` itself is excluded from the dirty-file snapshot so refreshing memory does not constantly make the working tree look dirty; other files such as a newly created `AGENTS.md` still show up.

### Context packs

Choose a context depth and copy either the **start prompt** or the full **pack**:

- **Quick** — fast orientation, current repository state, and latest handoff (default);
- **Task-specific** — include the task text, matching tasks/decisions, blockers, and validation;
- **Architecture** — architecture notes, module structure, and recorded decisions;
- **Full** — all memory files;
- **Emergency** — blockers, failing checks, sessions needing attention, and external changes.

The same inspect, context-pack, and refresh capabilities are available to agents over the Project Intelligence MCP tools. Inspect and context-pack are read-only; refresh requires explicit write access and is serialized so concurrent refreshes cannot mix generations.

## Running meaningful benchmarks

Benchmark Lab is only useful when the task changes something observable and the verification checks that change. A benchmark that runs `node verify.mjs` against a file the agent never touches will pass even if the agent produced nonsense.

### Create a suite

1. Open **Benchmark Lab** and choose the project.
2. Create a **New suite** and set a **Base ref** (a commit/branch such as `main`). The run pins this ref to a commit before starting.
3. Add one or more **Tasks**. For each task write the full prompt and a verification:
   - **Command check** — a shell command that runs after the agent finishes and exits `0` only when the result is correct.
   - **Manual review** — a human verdict and note after the attempt completes.
4. Add **Variants**. A variant targets an execution profile or a team preset. A team variant creates one thread per member; the attempt is accepted when a completed member verifies.
5. Save the suite.

Limits: up to 24 suites per project, 6 tasks, 4 variants, 5 repeats; a run may create at most 24 attempts and 40 threads. Attempts execute sequentially, and only one run can be active in an environment.

### Write a real verification check

Put the expected result in the repository worktree and assert on it. For a single-profile file task:

Task prompt:

```text
Create a file named result.txt in the repository root containing exactly one line: AUDIT_BENCH_OK. Do not modify any other file. When done, reply DONE.
```

Command check:

```text
node -e "const fs=require('fs');if(!fs.existsSync('result.txt')||fs.readFileSync('result.txt','utf8').trim()!=='AUDIT_BENCH_OK')process.exit(1);console.log('verified result.txt')"
```

The check runs inside the attempt's worktree, so `result.txt` is the file the agent actually produced. Keep checks deterministic, fast, and tied to the requested behavior; return a non-zero exit code for a wrong or missing result. Verification commands run through the platform shell (`cmd.exe` on Windows, `/bin/sh` on POSIX), time out after 120 seconds, and keep the last 800 characters of output.

### Read the results honestly

Open a run to see:

- run status, pinned base commit, attempts, and pass count;
- total cost, cost per passed task, observed input/output tokens, and cached input;
- each attempt's task, variant, status, duration, tokens, cost, and worktree;
- each member thread's verification output and a link to the real thread;
- manual review controls only for completed manual-verification attempts.

Usage and cost are nullable by design. Token totals come only from provider turn usage; missing counters stay unknown. Cost is priced from saved model rates, custom price overrides, and model aliases. If a model or upstream identifier is not priced, the attempt shows **Cost unknown** instead of `$0`.

Team attempts publish each completed member result while the attempt is still running, so the completed-thread count and thread details update before the whole team finishes.

Benchmark Lab and Telemetry count orchestration (root) provider turns. Usage scans the provider's transcripts, so it can include provider-internal helper calls that the orchestration protocol does not report. For example, Codex `Auto` mode runs a guardian auto-review subagent; that work appears in Usage and can make Usage cost higher than Benchmark Lab cost. The run detail states this beside the cost metrics. Use `Full access` only for trusted disposable worktrees when you want to avoid auto-review overhead.

To add pricing, open **Usage → Model prices → Custom model prices**, add the reported model ID, and either enter per-million-token prices or map it to a priced catalog model. For example, a custom upstream may report `deepseek-v4.1-flash` while the saved rate table has `opencode_go/deepseek-v4.1-flash`; map the former to the latter. Mapping applies to past usage shown in Usage and to future runs. A benchmark attempt that was already completed with an unknown stored cost keeps that stored value.

Benchmark deletion deletes the run record; it does not delete the threads and worktrees the run created. Clean those up separately when you no longer need them.

## Quick checks that prove the workspace is showing real data

Use these checks after changing NEXUS or setting up a new environment:

1. Run a real single-turn session. Confirm `Agents` gains a session, `Execution` gains a node/run, and `Telemetry` increments total runs and provider turns.
2. Launch a two-member team from `Agents`. Confirm two worktrees appear in `Coordination`, each member has its own branch, and both return the requested reply.
3. In a benchmark, intentionally break the verification command or expected file once. Confirm the attempt is reported as failed, not passed. Then fix it and run again; confirm the worktree contains the artifact and the command output appears in the attempt card.
4. In `Intelligence`, initialize memory, edit a tracked file without refreshing, and reopen `Intelligence`. Confirm the badge changes to **External changes**, then refresh and confirm the file appears under uncommitted changes and memory returns to **Fresh**.
5. Make an uncommitted edit in a worktree and click **Refresh** in `Coordination`. Confirm the dirty count and changed-file count update. Change the worktree branch and confirm the branch metadata follows the real checkout.
6. Open `Usage` and compare provider/model totals with `Telemetry`. Prices may be rounded in the UI, and Usage can include provider-internal helper calls that root-turn telemetry cannot see. Unknown counters should stay unknown and priced sessions should show a real model/cost row.

## Behavior and limits to expect

- **Hidden tabs pause live subscriptions.** `Execution`, `Telemetry`, and `Coordination` reconnect when visible again. `Benchmark Lab` keeps its editor mounted while hidden so unsaved suite edits are not lost.
- **No background Git polling.** Coordination reacts to orchestration events; local edits outside an event require **Refresh**.
- **Sequential benchmark runs.** One active benchmark run per environment, with attempts executed one at a time to keep load bounded.
- **No automatic cleanup.** Benchmark threads and worktrees stay after deleting a run record.
- **Codex Auto review has hidden cost.** Codex `Auto` mode can run provider-internal guardian reviews. Their tokens and cost appear in `Usage`, not in root-turn `Benchmark Lab` or `Telemetry` totals. `Full access` avoids those reviews only on trusted disposable worktrees.
- **No fake cost or token numbers.** Missing provider usage and unpriced models are shown as unknown/not reported.
- **Mobile is outside this fork's NEXUS scope.** Web and desktop remain supported surfaces.

## Troubleshooting

- **A team is Unavailable.** A member's profile, provider, model, or option cannot be resolved, or a pending member exceeds the managed runtime-mode ceiling. Fix the profile/provider or policy; the reason is shown on the preset and launch card.
- **Benchmark cost is Unknown.** Add a model price or alias under Usage → Model prices → Custom model prices, then run the benchmark again.
- **Intelligence says External changes or Stale.** Click **Refresh** to rebuild memory from the current repository. If the manifest is corrupt, use **Rebuild memory**. If the button is disabled, the environment lacks filesystem write permission.
- **A benchmark verification failed.** Expand the attempt and read the captured output. Make sure the command runs correctly from the attempt's worktree directory; on Windows it runs in `cmd.exe`, not PowerShell, and shell quoting follows `cmd.exe` rules.
- **List data looks old in Coordination.** Click **Refresh** after manual file or branch changes; the live stream only sees orchestration events.

For developer setup, worktree rules, and verification commands, see `docs/operations/00_development.md` and `docs/internals/15_testing.md`.
