import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  BenchmarkAttempt,
  BenchmarkAttemptId,
  BenchmarkAttemptUpdateInput,
  BenchmarkManualVerdict,
  BenchmarkRunDetail,
  BenchmarkThreadResult,
  EnvironmentId,
  ExecutionProfileId,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  Clock3Icon,
  FlaskConicalIcon,
  GitCommitHorizontalIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { RelativeTime } from "~/components/RelativeTime";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  BENCHMARK_ATTEMPT_STATUS_LABELS,
  BENCHMARK_ATTEMPT_STATUS_TONES,
  BENCHMARK_EXECUTION_STATUS_LABELS,
  BENCHMARK_EXECUTION_STATUS_TONES,
  BENCHMARK_RUN_STATUS_LABELS,
  BENCHMARK_RUN_STATUS_TONES,
  BENCHMARK_VERIFICATION_STATUS_LABELS,
  BENCHMARK_VERIFICATION_STATUS_TONES,
  formatUsd,
  isActiveBenchmarkRunStatus,
  isTerminalBenchmarkRunStatus,
  type BadgeTone,
} from "./benchmarkLabels";

type AttemptUpdate = Omit<BenchmarkAttemptUpdateInput, "runId" | "attemptId">;

function StatusBadge(props: { readonly label: string; readonly tone: BadgeTone }) {
  return (
    <Badge variant={props.tone} size="sm">
      {props.label}
    </Badge>
  );
}

function sumKnown(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

function aggregateAttemptMetrics(attempts: ReadonlyArray<BenchmarkAttempt>) {
  const passed = attempts.filter(
    (attempt) => attempt.status === "completed" && attempt.verificationStatus === "passed",
  ).length;
  const unpriced = attempts.filter((attempt) => attempt.costUsd === null).length;
  const totalCost =
    attempts.length > 0 && unpriced === 0
      ? attempts.reduce((total, attempt) => total + (attempt.costUsd ?? 0), 0)
      : null;
  const costPerPassed = totalCost !== null && passed > 0 ? totalCost / passed : null;
  const usageStatuses = attempts.map((attempt) => attempt.usageStatus);
  const usageStatus =
    attempts.length === 0 || usageStatuses.every((status) => status === "unavailable")
      ? "unavailable"
      : usageStatuses.every((status) => status === "complete")
        ? "complete"
        : "partial";
  const durations = attempts
    .map((attempt) => attempt.durationMs)
    .filter((duration): duration is number => duration !== null);
  return {
    passed,
    unpriced,
    totalCost,
    costPerPassed,
    usageStatus,
    inputTokens: sumKnown(attempts.map((attempt) => attempt.inputTokens)),
    cachedInputTokens: sumKnown(attempts.map((attempt) => attempt.cachedInputTokens)),
    outputTokens: sumKnown(attempts.map((attempt) => attempt.outputTokens)),
    otherInputTokens: sumKnown(attempts.map((attempt) => attempt.otherInputTokens)),
    otherOutputTokens: sumKnown(attempts.map((attempt) => attempt.otherOutputTokens)),
    averageDurationMs:
      durations.length === 0
        ? null
        : durations.reduce((total, duration) => total + duration, 0) / durations.length,
  };
}

function MetricCard(props: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly detail?: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border/80 bg-background/60 px-3 py-2">
      <p className="text-2xs text-muted-foreground">{props.label}</p>
      <p className="mt-0.5 truncate text-base font-medium text-foreground tabular-nums">
        {props.value}
      </p>
      {props.detail === undefined ? null : (
        <p className="mt-0.5 truncate text-2xs text-muted-foreground">{props.detail}</p>
      )}
    </div>
  );
}

function AttemptReviewControls(props: {
  readonly attempt: BenchmarkAttempt;
  readonly disabled: boolean;
  readonly onUpdate: (update: AttemptUpdate) => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [interventions, setInterventions] = useState(String(props.attempt.manualInterventions));
  const [note, setNote] = useState(props.attempt.note);
  const [saving, setSaving] = useState(false);
  const parsedInterventions = Math.min(99, Math.max(0, Number.parseInt(interventions, 10) || 0));
  const save = async (update: AttemptUpdate) => {
    if (props.disabled || saving) return;
    setSaving(true);
    try {
      await props.onUpdate(update);
    } finally {
      setSaving(false);
    }
  };

  const setVerdict = (verdict: BenchmarkManualVerdict | null) =>
    void save({
      verdict,
      manualInterventions: parsedInterventions,
      note,
    });

  return (
    <div className="mt-3 rounded-md border border-border/80 bg-background/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-foreground">
          <T>Manual verdict</T>
        </span>
        <Badge
          variant={
            props.attempt.verdict === "passed"
              ? "success"
              : props.attempt.verdict === "failed"
                ? "error"
                : "warning"
          }
          size="sm"
        >
          {messages(BENCHMARK_VERIFICATION_STATUS_LABELS[props.attempt.verificationStatus])}
        </Badge>
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">
        <T>Mark the verified output, or clear the verdict while reviewing.</T>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant={props.attempt.verdict === "passed" ? "default" : "outline"}
          disabled={props.disabled || saving}
          onClick={() => setVerdict("passed")}
        >
          <CheckCircle2Icon aria-hidden="true" />
          <T>Pass</T>
        </Button>
        <Button
          size="xs"
          variant={props.attempt.verdict === "failed" ? "destructive" : "outline"}
          disabled={props.disabled || saving}
          onClick={() => setVerdict("failed")}
        >
          <T>Fail</T>
        </Button>
        {props.attempt.verdict === null ? null : (
          <Button
            size="xs"
            variant="ghost"
            disabled={props.disabled || saving}
            onClick={() => setVerdict(null)}
          >
            <T>Clear</T>
          </Button>
        )}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <label className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground">
          <T>Manual interventions</T>
          <Input
            type="number"
            min={0}
            max={99}
            value={interventions}
            disabled={props.disabled || saving}
            onChange={(event) => setInterventions(event.currentTarget.value)}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground">
          <T>Review note</T>
          <Input
            value={note}
            maxLength={1000}
            disabled={props.disabled || saving}
            placeholder={gt`Optional note about this result`}
            onChange={(event) => setNote(event.currentTarget.value)}
          />
        </label>
      </div>
      <div className="mt-2 flex justify-end">
        <Button
          size="xs"
          variant="outline"
          disabled={props.disabled || saving}
          onClick={() =>
            void save({
              manualInterventions: parsedInterventions,
              note,
            })
          }
        >
          {saving ? <T>Saving…</T> : <T>Save review</T>}
        </Button>
      </div>
    </div>
  );
}

function ThreadResultCard(props: {
  readonly environmentId: EnvironmentId;
  readonly thread: BenchmarkThreadResult;
  readonly profileName: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { thread } = props;
  const resultRoute = buildThreadRouteParams(scopeThreadRef(props.environmentId, thread.threadId));
  const name = thread.memberName ?? props.profileName ?? thread.executionProfileId;
  const tokenInput = thread.inputTokens === null ? "-" : formatTokens(thread.inputTokens, locale);
  const tokenOutput =
    thread.outputTokens === null ? "-" : formatTokens(thread.outputTokens, locale);
  const tokenCached =
    thread.cachedInputTokens === null ? null : formatTokens(thread.cachedInputTokens, locale);
  const hasTokens = thread.inputTokens !== null || thread.outputTokens !== null;

  return (
    <div className="rounded-md border border-border/80 bg-background/70 p-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-foreground">{name}</p>
          <p className="mt-0.5 truncate text-2xs text-muted-foreground">
            {formatModelSlugName(thread.modelSelection.model)}
            {thread.reasoningLabel === null ? "" : ` · ${thread.reasoningLabel}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          <StatusBadge
            label={messages(BENCHMARK_EXECUTION_STATUS_LABELS[thread.status])}
            tone={BENCHMARK_EXECUTION_STATUS_TONES[thread.status]}
          />
          <Badge variant={BENCHMARK_VERIFICATION_STATUS_TONES[thread.verificationStatus]} size="sm">
            {messages(BENCHMARK_VERIFICATION_STATUS_LABELS[thread.verificationStatus])}
          </Badge>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        {thread.durationMs === null ? null : (
          <span>
            <T>Duration</T> {formatDuration(thread.durationMs)}
          </span>
        )}
        {thread.queueWaitMs === null ? null : (
          <span>
            <T>Queue wait</T> {formatDuration(thread.queueWaitMs)}
          </span>
        )}
        {thread.runCount > 0 ? (
          <span>
            <T>Runs</T> {thread.runCount}
          </span>
        ) : null}
        <span>
          {!hasTokens ? (
            <T>Tokens not reported</T>
          ) : (
            <>{gt`input ${{ input: tokenInput }} · output ${{ output: tokenOutput }}`}</>
          )}
        </span>
        {tokenCached === null ? null : (
          <span>
            <T>Cached input</T> {tokenCached}
          </span>
        )}
        {thread.otherInputTokens === null && thread.otherOutputTokens === null ? null : (
          <span>
            {gt`Other usage: ${{ input: formatTokens(thread.otherInputTokens ?? 0, locale) }} in / ${{ output: formatTokens(thread.otherOutputTokens ?? 0, locale) }} out`}
          </span>
        )}
        <span>
          {thread.costUsd === null ? <T>Cost unknown</T> : formatUsd(thread.costUsd, locale)}
        </span>
      </div>

      {thread.observedModels.length === 0 ? null : (
        <p className="mt-1 truncate text-2xs text-muted-foreground">
          <T>Observed models</T>: {thread.observedModels.join(", ")}
        </p>
      )}

      {thread.worktreePath === null ? null : (
        <p className="mt-1 break-all font-mono text-2xs text-muted-foreground">
          {thread.worktreePath}
        </p>
      )}

      {thread.verificationOutput === null || thread.verificationOutput.length === 0 ? null : (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-2xs text-muted-foreground">
          {thread.verificationOutput}
        </pre>
      )}
      {thread.error === null ? null : (
        <p className="mt-2 break-words text-2xs text-destructive">{thread.error}</p>
      )}
      <div className="mt-2">
        <Button
          size="xs"
          variant="ghost"
          render={<Link to="/$environmentId/$threadId" params={resultRoute} />}
        >
          <T>Open thread</T>
          <ArrowUpRightIcon aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

function AttemptCard(props: {
  readonly environmentId: EnvironmentId;
  readonly attempt: BenchmarkAttempt;
  readonly profileNames: ReadonlyMap<ExecutionProfileId, string> | null;
  readonly runTerminal: boolean;
  readonly canOperate: boolean;
  readonly taskType: "command" | "manual";
  readonly showRepeat: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onUpdate: (update: AttemptUpdate) => Promise<void>;
}) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { attempt } = props;
  const completedThreads = attempt.threads.filter((thread) => thread.status === "completed").length;
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background/40">
      <button
        type="button"
        className="flex w-full min-w-0 items-start gap-2 border-0 bg-transparent p-2.5 text-left"
        aria-expanded={props.expanded}
        onClick={props.onToggle}
      >
        <span className="mt-0.5 text-muted-foreground">
          {props.expanded ? (
            <ChevronDownIcon aria-hidden="true" className="size-4" />
          ) : (
            <ChevronRightIcon aria-hidden="true" className="size-4" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-medium text-foreground">
              {attempt.taskTitle}
            </span>
            <StatusBadge
              label={messages(BENCHMARK_ATTEMPT_STATUS_LABELS[attempt.status])}
              tone={BENCHMARK_ATTEMPT_STATUS_TONES[attempt.status]}
            />
            <Badge
              variant={BENCHMARK_VERIFICATION_STATUS_TONES[attempt.verificationStatus]}
              size="sm"
            >
              {messages(BENCHMARK_VERIFICATION_STATUS_LABELS[attempt.verificationStatus])}
            </Badge>
          </span>
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
            <span>{attempt.variantLabel}</span>
            {props.showRepeat ? (
              <span>
                <T>Repeat</T> {attempt.repeatIndex + 1}
              </span>
            ) : null}
            {attempt.durationMs === null ? null : <span>{formatDuration(attempt.durationMs)}</span>}
            {attempt.threads.length > 0 ? (
              <span>
                {completedThreads}/{attempt.threads.length} <T>threads completed</T>
              </span>
            ) : null}
            <span>
              {attempt.costUsd === null ? <T>Cost unknown</T> : formatUsd(attempt.costUsd, locale)}
            </span>
          </span>
        </span>
      </button>

      {props.expanded ? (
        <div className="border-t border-border px-2.5 pb-2.5 pt-2">
          {attempt.error === null ? null : (
            <p className="mb-2 break-words text-2xs text-destructive">{attempt.error}</p>
          )}
          <div className="flex flex-col gap-2">
            {attempt.threads.length === 0 ? (
              <p className="text-2xs text-muted-foreground">
                <T>Thread results appear when this attempt starts.</T>
              </p>
            ) : (
              attempt.threads.map((thread) => (
                <ThreadResultCard
                  key={thread.threadId}
                  environmentId={props.environmentId}
                  thread={thread}
                  profileName={props.profileNames?.get(thread.executionProfileId) ?? null}
                />
              ))
            )}
          </div>
          {props.taskType === "manual" && props.runTerminal && attempt.status === "completed" ? (
            <AttemptReviewControls
              attempt={attempt}
              disabled={!props.canOperate}
              onUpdate={props.onUpdate}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function BenchmarkRunDetailView(props: {
  readonly environmentId: EnvironmentId;
  readonly run: BenchmarkRunDetail | null;
  readonly canOperate: boolean;
  readonly onCancel: () => Promise<void>;
  readonly onDelete: () => Promise<void>;
  readonly onUpdateAttempt: (attemptId: BenchmarkAttemptId, update: AttemptUpdate) => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [expandedAttemptId, setExpandedAttemptId] = useState<BenchmarkAttemptId | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const run = props.run;

  if (run === null) {
    return (
      <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border p-6 text-center">
        <FlaskConicalIcon aria-hidden="true" className="size-6 text-muted-foreground/60" />
        <p className="text-sm font-medium text-foreground">
          <T>No benchmark runs yet</T>
        </p>
        <p className="max-w-sm text-xs text-muted-foreground">
          <T>Save a suite and start a run to compare execution profiles and team presets.</T>
        </p>
      </div>
    );
  }

  const active = isActiveBenchmarkRunStatus(run.run.status);
  const terminal = isTerminalBenchmarkRunStatus(run.run.status);
  const metrics = aggregateAttemptMetrics(run.attempts);
  const cachedInputDetail =
    metrics.cachedInputTokens === null ? null : (
      <>
        <T>Cached input</T> {formatTokens(metrics.cachedInputTokens, locale)}
      </>
    );
  const taskTypeById = new Map(run.tasks.map((task) => [task.id, task.verification.type]));
  const profileNamesByVariant = new Map(
    run.variants.map(
      (variant) =>
        [
          variant.id,
          new Map(variant.members.map((member) => [member.executionProfileId, member.profileName])),
        ] as const,
    ),
  );
  const cancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await props.onCancel();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <section className="min-w-0 rounded-lg border border-border bg-background/40">
      <div className="border-b border-border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="min-w-0 break-words text-sm font-medium text-foreground">
                {run.run.label}
              </h2>
              <Badge variant={BENCHMARK_RUN_STATUS_TONES[run.run.status]} size="sm">
                {messages(BENCHMARK_RUN_STATUS_LABELS[run.run.status])}
              </Badge>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
              <span>{run.run.suiteTitle}</span>
              <span className="inline-flex items-center gap-1">
                <GitCommitHorizontalIcon aria-hidden="true" className="size-3" />
                {run.run.baseRef}
                {run.run.baseCommit === null ? "" : ` @ ${run.run.baseCommit.slice(0, 8)}`}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock3Icon aria-hidden="true" className="size-3" />
                {run.run.completedAt === null ? <T>Started</T> : <T>Finished</T>}
                <RelativeTime
                  timestamp={run.run.completedAt ?? run.run.startedAt ?? run.run.createdAt}
                />
              </span>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {active && props.canOperate ? (
              <Button
                size="xs"
                variant="outline"
                disabled={cancelling || run.run.status === "cancelling"}
                onClick={() => void cancel()}
              >
                <SquareIcon aria-hidden="true" />
                <T>Cancel run</T>
              </Button>
            ) : null}
            {terminal && props.canOperate ? (
              confirmDelete ? (
                <div className="flex items-center gap-1">
                  <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(false)}>
                    <T>Keep</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="destructive"
                    onClick={() => {
                      setConfirmDelete(false);
                      void props.onDelete();
                    }}
                  >
                    <T>Delete run</T>
                  </Button>
                </div>
              ) : (
                <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(true)}>
                  <Trash2Icon aria-hidden="true" />
                  <T>Delete run</T>
                </Button>
              )
            ) : null}
          </div>
        </div>
        {run.run.error === null ? null : (
          <p className="mt-2 break-words rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-2 text-xs text-destructive">
            {run.run.error}
          </p>
        )}
      </div>

      <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label={<T>Passed</T>}
          value={`${metrics.passed} / ${run.attempts.length}`}
          {...(run.attempts.length > 0
            ? {
                detail: (
                  <>
                    {run.attempts.length} <T>attempts</T>
                  </>
                ),
              }
            : {})}
        />
        <MetricCard
          label={<T>Total cost</T>}
          value={metrics.totalCost === null ? <T>Unknown</T> : formatUsd(metrics.totalCost, locale)}
          {...(metrics.unpriced > 0
            ? {
                detail: (
                  <>
                    {metrics.unpriced} <T>unpriced</T>
                  </>
                ),
              }
            : {})}
        />
        <MetricCard
          label={<T>Cost per passed task</T>}
          value={
            metrics.costPerPassed === null
              ? metrics.passed === 0
                ? messages(msg("Not available"))
                : messages(msg("Unknown"))
              : formatUsd(metrics.costPerPassed, locale)
          }
          {...(metrics.passed === 0 ? { detail: <T>No passing result yet</T> } : {})}
        />
        <MetricCard
          label={<T>Observed tokens</T>}
          value={
            metrics.inputTokens === null && metrics.outputTokens === null
              ? messages(msg("Unknown"))
              : gt`input ${{ input: formatTokens(metrics.inputTokens ?? 0, locale) }} · output ${{ output: formatTokens(metrics.outputTokens ?? 0, locale) }}`
          }
          {...(metrics.usageStatus === "partial"
            ? { detail: <T>Partial usage coverage</T> }
            : metrics.usageStatus === "unavailable"
              ? { detail: <T>Provider did not report usage</T> }
              : metrics.otherInputTokens === null && metrics.otherOutputTokens === null
                ? cachedInputDetail === null
                  ? {}
                  : { detail: cachedInputDetail }
                : {
                    detail: (
                      <>
                        {gt`Other usage: ${{ input: formatTokens(metrics.otherInputTokens ?? 0, locale) }} in / ${{ output: formatTokens(metrics.otherOutputTokens ?? 0, locale) }} out`}
                      </>
                    ),
                  })}
        />
      </div>
      <p className="px-3 pb-2 text-2xs text-muted-foreground">
        <T>
          Costs cover orchestration turns only. Provider-internal helper calls such as Codex
          auto-review appear in Usage.
        </T>
      </p>

      <div className="px-3 pb-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-foreground">
            <T>Attempts</T>
          </h3>
          <span className="flex flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
            {metrics.averageDurationMs === null ? null : (
              <span>
                <T>Avg attempt</T> {formatDuration(metrics.averageDurationMs)}
              </span>
            )}
            {run.run.repeats === 1 ? (
              <T>1 repeat</T>
            ) : (
              <>
                {run.run.repeats} <T>repeats</T>
              </>
            )}
          </span>
        </div>
        <div className="flex flex-col gap-2">
          {run.attempts.map((attempt) => (
            <AttemptCard
              key={attempt.id}
              environmentId={props.environmentId}
              attempt={attempt}
              profileNames={profileNamesByVariant.get(attempt.variantId) ?? null}
              runTerminal={terminal}
              canOperate={props.canOperate}
              taskType={taskTypeById.get(attempt.taskId) ?? "manual"}
              showRepeat={run.run.repeats > 1}
              expanded={expandedAttemptId === attempt.id}
              onToggle={() =>
                setExpandedAttemptId((current) => (current === attempt.id ? null : attempt.id))
              }
              onUpdate={(update) => props.onUpdateAttempt(attempt.id, update)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
