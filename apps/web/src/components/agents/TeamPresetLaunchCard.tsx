import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, TeamPresetId, TeamPresetMemberId } from "@t3tools/contracts";
import { resolveTeamPresets, type TeamPresetResolution } from "@t3tools/shared/teamPresets";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { runtimeModeDenial } from "~/components/chat/runtimeModeConfig";
import {
  firstExecutionProfileDiagnosticText,
  firstTeamPresetDiagnosticText,
} from "~/components/executionProfileDiagnostics";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { withKnownWorkspaceModels } from "~/lib/executionProfileProviders";
import { useEnvironmentProviders } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { useTeamPresetLaunch } from "./useTeamPresetLaunch";

function statusSummary(
  resolution: TeamPresetResolution,
  gt: ReturnType<typeof useGT>,
  messages: ReturnType<typeof useMessages>,
): string {
  if (resolution.status === "ready") {
    return resolution.readyMemberCount === 1
      ? gt`1 teammate ready`
      : gt`All ${{ count: resolution.readyMemberCount }} teammates ready`;
  }
  if (resolution.status === "partial") {
    return gt`${{ ready: resolution.readyMemberCount }} of ${{ total: resolution.members.length }} teammates ready`;
  }
  return (
    firstTeamPresetDiagnosticText(resolution.reasonDiagnostics, messages) ?? gt`No teammate can run`
  );
}

function StatusBadge({ status }: { readonly status: TeamPresetResolution["status"] }) {
  return (
    <Badge
      variant={status === "ready" ? "success" : status === "partial" ? "warning" : "error"}
      size="sm"
    >
      {status === "ready" ? (
        <T>Ready</T>
      ) : status === "partial" ? (
        <T>Partial</T>
      ) : (
        <T>Unavailable</T>
      )}
    </Badge>
  );
}

export function TeamPresetLaunchCard(props: {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject;
  readonly baseBranch: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(props.environmentId);
  const providers = withKnownWorkspaceModels(
    useEnvironmentProviders().get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS,
  );
  const managedPolicy = useManagedPolicy(props.environmentId);
  const [selectedPresetId, setSelectedPresetId] = useState<TeamPresetId | null>(null);
  const [prompt, setPrompt] = useState("");
  const [launching, setLaunching] = useState(false);
  const [launchProgress, setLaunchProgress] = useState<{
    readonly presetId: TeamPresetId;
    readonly startedMemberIds: ReadonlyArray<TeamPresetMemberId>;
    readonly baseBranch: string | null;
  } | null>(null);
  const resolutions = resolveTeamPresets({
    presets: settings.teamPresets,
    profiles: settings.executionProfiles,
    providers,
    settings,
    projectId: props.project.id,
    cwd: props.project.workspaceRoot,
  });
  const selectedResolution =
    resolutions.find((resolution) => resolution.preset.id === selectedPresetId) ??
    resolutions.find((resolution) => resolution.status === "ready") ??
    resolutions[0] ??
    null;
  const priorProgress =
    launchProgress !== null && launchProgress.presetId === selectedResolution?.preset.id
      ? launchProgress
      : null;
  const startedMemberIds = (priorProgress?.startedMemberIds ?? []).filter(
    (memberId) =>
      selectedResolution?.members.some((member) => member.member.id === memberId) === true,
  );
  const effectiveBaseBranch = priorProgress === null ? props.baseBranch : priorProgress.baseBranch;
  const launchTeam = useTeamPresetLaunch({
    environmentId: props.environmentId,
    project: props.project,
    baseBranch: effectiveBaseBranch,
    startFromOrigin: settings.newWorktreesStartFromOrigin,
  });
  const pendingMemberCount =
    selectedResolution === null ? 0 : selectedResolution.members.length - startedMemberIds.length;
  const pendingPolicyDenials =
    selectedResolution?.members.map((member) =>
      startedMemberIds.includes(member.member.id) || member.status !== "ready"
        ? undefined
        : runtimeModeDenial(managedPolicy, member.runtimeMode, messages),
    ) ?? [];
  const firstPendingPolicyDenial =
    pendingPolicyDenials.find((denial) => denial !== undefined) ?? null;
  const displayStatus =
    selectedResolution?.status === "ready" && firstPendingPolicyDenial !== null
      ? "unavailable"
      : selectedResolution?.status;
  const canLaunch =
    !launching &&
    selectedResolution !== null &&
    selectedResolution.status === "ready" &&
    firstPendingPolicyDenial === null &&
    prompt.trim().length > 0 &&
    pendingMemberCount > 0;

  const startLaunch = async () => {
    if (!canLaunch || selectedResolution === null) return;
    setLaunching(true);
    try {
      const result = await launchTeam({
        preset: selectedResolution.preset,
        resolution: selectedResolution,
        prompt,
        skipMemberIds: startedMemberIds,
      });
      if (result.startedCount === 0 && result.failedCount === 0) return;
      const nextStarted = Array.from(new Set([...startedMemberIds, ...result.startedMemberIds]));
      if (nextStarted.length === selectedResolution.members.length) {
        setLaunchProgress(null);
        setPrompt("");
      } else {
        setLaunchProgress({
          presetId: selectedResolution.preset.id,
          startedMemberIds: nextStarted,
          baseBranch: effectiveBaseBranch,
        });
      }
    } finally {
      setLaunching(false);
    }
  };

  if (resolutions.length === 0) {
    return (
      <div className="mb-3 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
        <p>
          <T>No team presets configured.</T>
        </p>
        <Link
          to="/settings/team-presets"
          search={{ environmentId: props.environmentId }}
          className="mt-1 inline-block text-foreground underline underline-offset-2"
        >
          <T>Manage team presets</T>
        </Link>
      </div>
    );
  }

  return (
    <div
      className="mb-3 rounded-lg border border-border bg-background/40 p-3"
      data-team-preset-launch=""
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-xs font-medium text-foreground">
            <T>Launch a team</T>
          </h4>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {props.baseBranch === null ? (
              <T>
                Each teammate launches with the selected execution profile and its own instructions.
              </T>
            ) : (
              <T>Each teammate starts in its own worktree with its selected profile.</T>
            )}
          </p>
        </div>
        <Link
          to="/settings/team-presets"
          search={{ environmentId: props.environmentId }}
          className="shrink-0 text-xs text-foreground underline underline-offset-2"
        >
          <T>Manage team presets</T>
        </Link>
      </div>
      <div className="mt-2 grid gap-2">
        <Select
          value={selectedResolution?.preset.id ?? null}
          disabled={launching}
          onValueChange={(value) => {
            if (value !== null) {
              setSelectedPresetId(value as TeamPresetId);
            }
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Team preset`} className="w-full">
            <SelectValue>
              {(value: string) =>
                resolutions.find((resolution) => resolution.preset.id === value)?.preset.name ??
                gt`Select a team preset`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            {resolutions.map((resolution) => (
              <SelectItem key={resolution.preset.id} value={resolution.preset.id}>
                {resolution.preset.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>

        {selectedResolution ? (
          <div className="rounded-md border border-border/70 bg-background/60 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={displayStatus ?? "unavailable"} />
              <span className="text-2xs text-muted-foreground">
                {displayStatus === "unavailable" && firstPendingPolicyDenial !== null
                  ? firstPendingPolicyDenial
                  : statusSummary(selectedResolution, gt, messages)}
              </span>
            </div>
            <ul className="mt-1.5 flex list-none flex-col gap-1 p-0">
              {selectedResolution.members.map((member, index) => {
                const started = startedMemberIds.includes(member.member.id);
                const memberPolicyDenial = pendingPolicyDenials[index];
                return (
                  <li
                    key={member.member.id}
                    className="flex min-w-0 items-baseline justify-between gap-2 text-2xs"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-foreground">
                        {member.member.name}
                      </span>
                      {started ? (
                        <Badge variant="success" size="sm">
                          <T>Started</T>
                        </Badge>
                      ) : null}
                    </span>
                    <span
                      className={
                        memberPolicyDenial === undefined
                          ? "truncate text-right text-muted-foreground"
                          : "truncate text-right text-warning-foreground"
                      }
                    >
                      {memberPolicyDenial ??
                        (member.status === "ready" && member.model
                          ? member.model.name
                          : (firstExecutionProfileDiagnosticText(
                              member.reasonDiagnostics,
                              messages,
                            ) ??
                            member.reasons[0] ??
                            gt`Unavailable`))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {selectedResolution?.status !== "ready" && selectedResolution ? (
          <p className="text-2xs text-muted-foreground">
            {firstTeamPresetDiagnosticText(selectedResolution.reasonDiagnostics, messages) ?? (
              <T>All teammates must be ready before launching.</T>
            )}
          </p>
        ) : null}

        <Textarea
          aria-label={gt`Team task`}
          value={prompt}
          rows={3}
          disabled={launching}
          placeholder={gt`Describe what the team should accomplish.`}
          onChange={(event) => {
            setPrompt(event.currentTarget.value);
          }}
        />
        <div className="flex items-center justify-end">
          <Button size="xs" disabled={!canLaunch} onClick={() => void startLaunch()}>
            {launching ? <Spinner size="xs" aria-hidden="true" /> : null}
            {startedMemberIds.length > 0 ? <T>Launch remaining</T> : <T>Launch team</T>}
          </Button>
        </div>
      </div>
    </div>
  );
}
