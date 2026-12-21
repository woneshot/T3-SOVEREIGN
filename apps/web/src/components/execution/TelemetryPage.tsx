import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ExecutionRunSummary,
  ExecutionTelemetryModelRow,
  ExecutionTelemetryProviderRow,
  ExecutionTelemetrySnapshot,
  ExecutionTelemetryTiming,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { msg, T, useMessages } from "gt-react";
import {
  ActivityIcon,
  ChartNoAxesColumnIcon,
  ClockIcon,
  GaugeIcon,
  GitForkIcon,
  LayersIcon,
  ListTreeIcon,
  RefreshCwIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useDocumentVisible } from "~/hooks/useDocumentVisible";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { ExecutionEnvironmentSelect } from "./ExecutionEnvironmentSelect";
import {
  EXECUTION_RUN_STATUS_SEGMENTS,
  EXECUTION_STATUS_LABELS,
  EXECUTION_STATUS_TONES,
} from "./executionLabels";
import { useExecutionEnvironment } from "./useExecutionEnvironment";

const UNKNOWN_MODEL_LABEL = msg("Unknown model");
const SMALL_SAMPLE_THRESHOLD = 5;

export function TelemetryPage() {
  const visible = useDocumentVisible();
  const selection = useExecutionEnvironment();

  return (
    <SidebarInset
      {...workspaceAreaProps("telemetry", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-telemetry-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <ChartNoAxesColumnIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Telemetry</T>
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ExecutionEnvironmentSelect
            environments={selection.environments}
            environmentId={selection.environmentId}
            onSelect={selection.selectEnvironment}
          />
          <Button size="sm" variant="ghost" render={<Link to="/execution" />}>
            <ListTreeIcon />
            <span className="hidden sm:inline">
              <T>Execution</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      {!selection.isReady ? (
        <CenteredState>
          <Spinner size="sm" />
          <T>Loading…</T>
        </CenteredState>
      ) : selection.environmentId === null ? (
        <CenteredState>
          <T>No environment permits orchestration read access.</T>
        </CenteredState>
      ) : !visible ? (
        <CenteredState>
          <T>Updates pause while this tab is hidden.</T>
        </CenteredState>
      ) : (
        <TelemetryLive key={selection.environmentId} environmentId={selection.environmentId} />
      )}
    </SidebarInset>
  );
}

function TelemetryLive(props: { readonly environmentId: EnvironmentId }) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const query = useEnvironmentQuery(
    serverEnvironment.executionOverview({
      environmentId: props.environmentId,
      input: { includeGraph: false, includeTelemetry: true },
    }),
  );
  const snapshot = query.data;

  if (snapshot === null) {
    if (query.error !== null) {
      return <ErrorState message={query.error} onRetry={query.refresh} />;
    }
    return (
      <CenteredState>
        <Spinner size="sm" />
        <T>Loading…</T>
      </CenteredState>
    );
  }
  const telemetry = snapshot.telemetry;
  if (telemetry === undefined) {
    return (
      <CenteredState>
        <div className="flex flex-col items-center gap-2">
          <p className="max-w-md text-xs text-destructive">
            <T>Telemetry is unavailable.</T>
          </p>
          <Button size="xs" variant="outline" onClick={query.refresh}>
            <RefreshCwIcon />
            <T>Retry</T>
          </Button>
        </div>
      </CenteredState>
    );
  }

  return (
    <div
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain"
      data-telemetry-content=""
    >
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <ActivityIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <h2 className="font-medium text-foreground">
              <T>Live telemetry</T>
            </h2>
          </div>
          <span className="ml-auto whitespace-nowrap text-2xs text-muted-foreground">
            <T>Synced through event</T> #{snapshot.sequence} ·{" "}
            {formatRelativeTimeLabel(snapshot.generatedAt, nowMs, messages)}
          </span>
        </div>

        <RunsOverview telemetry={telemetry} />

        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          <TimingCard telemetry={telemetry} messages={messages} />
          <TokenUsageCard telemetry={telemetry} locale={locale} />
        </div>

        <RunsListSection
          headingId="telemetry-active-runs-heading"
          title={<T>Active runs</T>}
          subtitle={<T>Queued and currently executing turns.</T>}
          empty={<T>No active runs.</T>}
          runs={telemetry.activeRuns}
          environmentId={props.environmentId}
          nowMs={nowMs}
          locale={locale}
          messages={messages}
          active
        />

        <RunsListSection
          headingId="telemetry-recent-runs-heading"
          title={<T>Recent runs</T>}
          subtitle={<T>Latest finished runs.</T>}
          empty={<T>No finished runs yet.</T>}
          runs={telemetry.recentRuns}
          environmentId={props.environmentId}
          nowMs={nowMs}
          locale={locale}
          messages={messages}
        />

        <SubagentsWorkflowsCard telemetry={telemetry} />
        <BreakdownCard telemetry={telemetry} locale={locale} messages={messages} />
      </div>
    </div>
  );
}

function RunsOverview(props: { readonly telemetry: ExecutionTelemetrySnapshot }) {
  const messages = useMessages();
  const { runs } = props.telemetry;
  const segments = EXECUTION_RUN_STATUS_SEGMENTS.map((segment) => ({
    status: segment.status,
    count: runs[segment.key],
  })).filter((segment) => segment.count > 0);

  return (
    <section
      aria-labelledby="telemetry-runs-heading"
      className="min-w-0 rounded-lg border border-border bg-background/35 p-3"
    >
      <SectionHeading
        id="telemetry-runs-heading"
        icon={<GaugeIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
        title={<T>Runs</T>}
      />
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Metric label={<T>Active runs</T>} value={runs.active} />
        <Metric label={<T>Total runs</T>} value={runs.total} />
        <Metric label={<T>Completed</T>} value={runs.completed} />
        <Metric label={<T>Failed</T>} value={runs.failed} />
        <Metric label={<T>Rolled back</T>} value={runs.rolledBack} />
        <Metric label={<T>Active nodes</T>} value={props.telemetry.activeNodes} />
      </div>
      {segments.length > 0 ? (
        <div className="mt-3">
          <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-muted">
            {segments.map((segment) => (
              <span
                key={segment.status}
                className={cn("h-full", EXECUTION_STATUS_TONES[segment.status].bar)}
                style={{ width: `${(segment.count / runs.total) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-2 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-2xs text-muted-foreground">
            {segments.map((segment) => (
              <li key={segment.status} className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    EXECUTION_STATUS_TONES[segment.status].dot,
                  )}
                />
                <span>{messages(EXECUTION_STATUS_LABELS[segment.status])}</span>
                <span className="tabular-nums text-foreground/80">{segment.count}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function TimingCard(props: {
  readonly telemetry: ExecutionTelemetrySnapshot;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  return (
    <section
      aria-labelledby="telemetry-timing-heading"
      className="min-w-0 rounded-lg border border-border bg-background/35 p-3"
    >
      <SectionHeading
        id="telemetry-timing-heading"
        icon={<ClockIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
        title={<T>Run timing</T>}
      />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <TimingBlock
          title={<T>Duration</T>}
          timing={props.telemetry.duration}
          messages={props.messages}
        />
        <TimingBlock
          title={<T>Queue wait</T>}
          timing={props.telemetry.queueWait}
          messages={props.messages}
        />
      </div>
    </section>
  );
}

function TimingBlock(props: {
  readonly title: ReactNode;
  readonly timing: ExecutionTelemetryTiming;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  const { timing } = props;
  return (
    <div className="min-w-0 rounded-md border border-border/70 bg-background/40 p-2.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="truncate text-xs font-medium text-foreground">{props.title}</h3>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <T>Samples</T> {timing.samples}
        </span>
      </div>
      {timing.samples === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          <T>No completed runs measured yet.</T>
        </p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <TimingStat
              label={<T>Average</T>}
              value={formatTimingValue(timing.averageMs, props.messages)}
            />
            <TimingStat
              label={<T>P50</T>}
              value={formatTimingValue(timing.p50Ms, props.messages)}
            />
            <TimingStat
              label={<T>P95</T>}
              value={formatTimingValue(timing.p95Ms, props.messages)}
            />
          </div>
          {timing.samples < SMALL_SAMPLE_THRESHOLD ? (
            <p className="mt-2 text-2xs text-muted-foreground">
              <T>P95 is based on a small sample.</T>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function TimingStat(props: { readonly label: ReactNode; readonly value: string | null }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-2xs text-muted-foreground">{props.label}</div>
      <div className="mt-0.5 truncate text-xs font-medium text-foreground tabular-nums">
        {props.value === null ? <T>Not reported</T> : props.value}
      </div>
    </div>
  );
}

function TokenUsageCard(props: {
  readonly telemetry: ExecutionTelemetrySnapshot;
  readonly locale: string | undefined;
}) {
  const { tokens } = props.telemetry;
  const hasReportedUsage =
    tokens.completeTurns > 0 ||
    tokens.inputTokens > 0 ||
    tokens.cachedInputTokens > 0 ||
    tokens.outputTokens > 0 ||
    tokens.reasoningTokens > 0 ||
    tokens.otherInputTokens > 0 ||
    tokens.otherOutputTokens > 0;

  return (
    <section
      aria-labelledby="telemetry-tokens-heading"
      className="min-w-0 rounded-lg border border-border bg-background/35 p-3"
    >
      <SectionHeading
        id="telemetry-tokens-heading"
        icon={
          <ChartNoAxesColumnIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        }
        title={<T>Token usage</T>}
      />
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Metric label={<T>Provider turns</T>} value={tokens.turns} />
        <Metric label={<T>Complete</T>} value={tokens.completeTurns} />
        <Metric label={<T>Partial</T>} value={tokens.partialTurns} />
        <Metric label={<T>Unavailable</T>} value={tokens.unavailableTurns} />
        <Metric label={<T>Unknown</T>} value={tokens.unknownTurns} />
        <Metric label={<T>Local commands</T>} value={tokens.localCommandTurns} />
      </div>
      {!hasReportedUsage ? (
        <p className="mt-3 text-xs text-muted-foreground">
          <T>No token usage reported yet.</T>
        </p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <TokenStat
              label={<T>Input tokens</T>}
              value={tokens.inputTokens}
              locale={props.locale}
            />
            <TokenStat
              label={<T>Cached input</T>}
              value={tokens.cachedInputTokens}
              locale={props.locale}
            />
            <TokenStat
              label={<T>Output tokens</T>}
              value={tokens.outputTokens}
              locale={props.locale}
            />
            <TokenStat
              label={<T>Reasoning</T>}
              value={tokens.reasoningTokens}
              locale={props.locale}
            />
            <TokenStat
              label={<T>Other input</T>}
              value={tokens.otherInputTokens}
              locale={props.locale}
            />
            <TokenStat
              label={<T>Other output</T>}
              value={tokens.otherOutputTokens}
              locale={props.locale}
            />
          </div>
          <p className="mt-2 text-2xs text-muted-foreground">
            <T>Input includes cached tokens; output includes reasoning tokens.</T>
          </p>
          <p className="text-2xs text-muted-foreground">
            <T>Other counts cover provider work outside the root agent.</T>
          </p>
        </>
      )}
    </section>
  );
}

function TokenStat(props: {
  readonly label: ReactNode;
  readonly value: number;
  readonly locale: string | undefined;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border/70 bg-background/40 px-2.5 py-2">
      <div className="truncate text-2xs text-muted-foreground">{props.label}</div>
      <div className="mt-0.5 truncate text-sm font-semibold text-foreground tabular-nums">
        {formatTokens(props.value, props.locale)}
      </div>
    </div>
  );
}

function SubagentsWorkflowsCard(props: { readonly telemetry: ExecutionTelemetrySnapshot }) {
  const { subagents, workflows } = props.telemetry;
  return (
    <section
      aria-labelledby="telemetry-workflows-heading"
      className="min-w-0 rounded-lg border border-border bg-background/35 p-3"
    >
      <SectionHeading
        id="telemetry-workflows-heading"
        icon={<WorkflowIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
        title={<T>Subagents and workflows</T>}
      />
      <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <GitForkIcon aria-hidden="true" className="size-3 shrink-0" />
            <T>Subagents</T>
          </h3>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Metric label={<T>Total</T>} value={subagents.total} />
            <Metric label={<T>Active</T>} value={subagents.active} />
            <Metric label={<T>Completed</T>} value={subagents.completed} />
            <Metric label={<T>Failed</T>} value={subagents.failed} />
            <Metric label={<T>Interrupted</T>} value={subagents.interrupted} />
            <Metric label={<T>Cancelled</T>} value={subagents.cancelled} />
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <WorkflowIcon aria-hidden="true" className="size-3 shrink-0" />
            <T>Provider-native workflows</T>
          </h3>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <Metric label={<T>Total</T>} value={workflows.providerTotal} />
            <Metric label={<T>Active</T>} value={workflows.providerActive} />
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <ListTreeIcon aria-hidden="true" className="size-3 shrink-0" />
            <T>Engine workflows</T>
          </h3>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Metric label={<T>Total</T>} value={workflows.engineTotal} />
            <Metric label={<T>Active</T>} value={workflows.engineActive} />
            <Metric label={<T>Waiting</T>} value={workflows.engineWaiting} />
            <Metric label={<T>Paused</T>} value={workflows.enginePaused} />
            <Metric label={<T>Completed</T>} value={workflows.engineCompleted} />
            <Metric label={<T>Stopped</T>} value={workflows.engineStopped} />
            <Metric label={<T>Skipped</T>} value={workflows.engineSkipped} />
            <Metric label={<T>Cancelled</T>} value={workflows.engineCancelled} />
          </div>
        </div>
      </div>
    </section>
  );
}

function BreakdownCard(props: {
  readonly telemetry: ExecutionTelemetrySnapshot;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  return (
    <section
      aria-labelledby="telemetry-breakdown-heading"
      className="min-w-0 rounded-lg border border-border bg-background/35 p-3"
    >
      <SectionHeading
        id="telemetry-breakdown-heading"
        icon={<LayersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
        title={<T>Provider and model breakdown</T>}
      />
      <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
        <ProviderBreakdown
          providers={props.telemetry.providers}
          locale={props.locale}
          messages={props.messages}
        />
        <ModelBreakdown
          models={props.telemetry.models}
          locale={props.locale}
          messages={props.messages}
        />
      </div>
    </section>
  );
}

function ProviderBreakdown(props: {
  readonly providers: ReadonlyArray<ExecutionTelemetryProviderRow>;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  return (
    <div className="min-w-0">
      <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
        <T>Providers</T>
      </h3>
      {props.providers.length === 0 ? (
        <p className="mt-1.5 rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
          <T>No provider runs yet.</T>
        </p>
      ) : (
        <ul className="mt-1.5 flex list-none flex-col gap-1.5 p-0">
          {props.providers.map((provider) => (
            <BreakdownRow
              key={provider.providerInstanceId}
              title={provider.providerInstanceId}
              subtitle={null}
              runs={provider.runs}
              activeRuns={provider.activeRuns}
              failedRuns={provider.failedRuns}
              durationSamples={provider.durationSamples}
              durationMs={provider.durationMs}
              turnsWithUsage={provider.turnsWithUsage}
              inputTokens={provider.inputTokens}
              outputTokens={provider.outputTokens}
              locale={props.locale}
              messages={props.messages}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ModelBreakdown(props: {
  readonly models: ReadonlyArray<ExecutionTelemetryModelRow>;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          <T>Models</T>
        </h3>
        <span className="shrink-0 text-2xs text-muted-foreground">
          <T>Top 8 by runs</T>
        </span>
      </div>
      {props.models.length === 0 ? (
        <p className="mt-1.5 rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
          <T>No model runs yet.</T>
        </p>
      ) : (
        <ul className="mt-1.5 flex list-none flex-col gap-1.5 p-0">
          {props.models.map((model) => (
            <BreakdownRow
              key={`${model.providerInstanceId}:${model.model}`}
              title={
                model.model.trim().length === 0
                  ? props.messages(UNKNOWN_MODEL_LABEL)
                  : formatModelSlugName(model.model)
              }
              subtitle={model.providerInstanceId}
              runs={model.runs}
              activeRuns={model.activeRuns}
              failedRuns={model.failedRuns}
              durationSamples={model.durationSamples}
              durationMs={model.durationMs}
              turnsWithUsage={model.turnsWithUsage}
              inputTokens={model.inputTokens}
              outputTokens={model.outputTokens}
              locale={props.locale}
              messages={props.messages}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function BreakdownRow(props: {
  readonly title: string;
  readonly subtitle: string | null;
  readonly runs: number;
  readonly activeRuns: number;
  readonly failedRuns: number;
  readonly durationSamples: number;
  readonly durationMs: number;
  readonly turnsWithUsage: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  const averageDuration =
    props.durationSamples > 0
      ? formatDuration(Math.round(props.durationMs / props.durationSamples), props.messages)
      : null;
  return (
    <li className="min-w-0 rounded-md border border-border/70 bg-background/40 p-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {props.title}
        </span>
        {props.subtitle !== null ? (
          <span className="min-w-0 max-w-36 truncate text-2xs text-muted-foreground">
            {props.subtitle}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        <InlineMetric label={<T>Runs</T>} value={props.runs} />
        <InlineMetric label={<T>Active</T>} value={props.activeRuns} />
        <InlineMetric label={<T>Failed</T>} value={props.failedRuns} />
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span>
            <T>Average duration</T>
          </span>
          <span className="tabular-nums text-foreground/80">
            {averageDuration === null ? <T>Not reported</T> : averageDuration}
          </span>
        </span>
        {props.turnsWithUsage > 0 ? (
          <>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span>
                <T>Input</T>
              </span>
              <span className="tabular-nums text-foreground/80">
                {formatTokens(props.inputTokens, props.locale)}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span>
                <T>Output</T>
              </span>
              <span className="tabular-nums text-foreground/80">
                {formatTokens(props.outputTokens, props.locale)}
              </span>
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">
            <T>Token usage not reported</T>
          </span>
        )}
      </div>
    </li>
  );
}

function RunsListSection(props: {
  readonly headingId: string;
  readonly title: ReactNode;
  readonly subtitle: ReactNode;
  readonly empty: ReactNode;
  readonly runs: ReadonlyArray<ExecutionRunSummary>;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
  readonly active?: boolean;
}) {
  return (
    <section
      aria-labelledby={props.headingId}
      className="min-w-0 rounded-lg border border-border bg-background/35"
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2">
        <h2 id={props.headingId} className="shrink-0 text-xs font-medium text-foreground">
          {props.title}
        </h2>
        <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground tabular-nums">
          {props.runs.length}
        </span>
        <span className="ml-auto hidden min-w-0 truncate text-2xs text-muted-foreground sm:inline">
          {props.subtitle}
        </span>
      </header>
      {props.runs.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="flex list-none flex-col divide-y divide-border/60 p-0">
          {props.runs.map((run) => (
            <RunRow
              key={run.runId}
              run={run}
              environmentId={props.environmentId}
              nowMs={props.nowMs}
              locale={props.locale}
              messages={props.messages}
              active={props.active === true}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RunRow(props: {
  readonly run: ExecutionRunSummary;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly locale: string | undefined;
  readonly messages: ReturnType<typeof useMessages>;
  readonly active: boolean;
}) {
  const { run } = props;
  const tone = EXECUTION_STATUS_TONES[run.status];
  const route = {
    to: "/$environmentId/$threadId" as const,
    params: buildThreadRouteParams(scopeThreadRef(props.environmentId, run.threadId)),
  };
  const title = run.title.trim().length > 0 ? run.title : run.runId;

  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <span
          aria-hidden="true"
          className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", tone.dot)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              {...route}
              className="min-w-0 truncate text-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {title}
            </Link>
            <span className={cn("shrink-0 text-2xs font-medium", tone.text)}>
              {props.messages(EXECUTION_STATUS_LABELS[run.status])}
            </span>
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
            <span className="max-w-full truncate">
              {run.model.trim().length > 0
                ? formatModelSlugName(run.model)
                : props.messages(UNKNOWN_MODEL_LABEL)}
            </span>
            <span className="max-w-full truncate">{run.providerInstanceId}</span>
            <span className="whitespace-nowrap">
              <T>Requested</T>{" "}
              {formatRelativeTimeLabel(run.requestedAt, props.nowMs, props.messages)}
            </span>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-2xs text-muted-foreground sm:justify-end sm:pl-0">
        {props.active ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span>
              <T>Started</T>
            </span>
            <span className="tabular-nums text-foreground/80">
              {run.startedAt === null ? (
                <T>Not reported</T>
              ) : (
                formatRelativeTimeLabel(run.startedAt, props.nowMs, props.messages)
              )}
            </span>
          </span>
        ) : (
          <>
            <RunDurationStat
              label={<T>Duration</T>}
              value={run.durationMs}
              messages={props.messages}
            />
            <RunDurationStat
              label={<T>Queue wait</T>}
              value={run.queueWaitMs}
              messages={props.messages}
            />
          </>
        )}
        <RunTokens
          inputTokens={run.inputTokens}
          outputTokens={run.outputTokens}
          locale={props.locale}
        />
      </div>
    </li>
  );
}

function RunDurationStat(props: {
  readonly label: ReactNode;
  readonly value: number | null | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span>{props.label}</span>
      <span className="tabular-nums text-foreground/80">
        {props.value == null ? <T>Not reported</T> : formatDuration(props.value, props.messages)}
      </span>
    </span>
  );
}

function RunTokens(props: {
  readonly inputTokens: number | null | undefined;
  readonly outputTokens: number | null | undefined;
  readonly locale: string | undefined;
}) {
  if (props.inputTokens == null && props.outputTokens == null) {
    return (
      <span className="text-muted-foreground">
        <T>Token usage not reported</T>
      </span>
    );
  }
  return (
    <>
      {props.inputTokens != null ? (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span>
            <T>Input</T>
          </span>
          <span className="tabular-nums text-foreground/80">
            {formatTokens(props.inputTokens, props.locale)}
          </span>
        </span>
      ) : null}
      {props.outputTokens != null ? (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span>
            <T>Output</T>
          </span>
          <span className="tabular-nums text-foreground/80">
            {formatTokens(props.outputTokens, props.locale)}
          </span>
        </span>
      ) : null}
    </>
  );
}

function InlineMetric(props: { readonly label: ReactNode; readonly value: number }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span>{props.label}</span>
      <span className="tabular-nums text-foreground/80">{props.value}</span>
    </span>
  );
}

function Metric(props: { readonly label: ReactNode; readonly value: number }) {
  return (
    <div className="min-w-0 rounded-md border border-border/70 bg-background/40 px-2.5 py-2">
      <div className="truncate text-2xs text-muted-foreground">{props.label}</div>
      <div className="mt-0.5 truncate text-sm font-semibold text-foreground tabular-nums">
        {props.value}
      </div>
    </div>
  );
}

function SectionHeading(props: {
  readonly id: string;
  readonly icon: ReactNode;
  readonly title: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {props.icon}
      <h2 id={props.id} className="truncate text-xs font-medium text-foreground">
        {props.title}
      </h2>
    </div>
  );
}

function ErrorState(props: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <CenteredState>
      <div className="flex flex-col items-center gap-2">
        <p className="max-w-md text-xs text-destructive">{props.message}</p>
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          <RefreshCwIcon />
          <T>Retry</T>
        </Button>
      </div>
    </CenteredState>
  );
}

function CenteredState({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}

function formatTimingValue(
  value: number | null | undefined,
  messages: ReturnType<typeof useMessages>,
): string | null {
  return value == null || !Number.isFinite(value) ? null : formatDuration(value, messages);
}
