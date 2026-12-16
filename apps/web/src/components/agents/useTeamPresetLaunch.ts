import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, TeamPreset, TeamPresetMemberId, ThreadId } from "@t3tools/contracts";
import { mergeTeamMemberContext, type TeamPresetResolution } from "@t3tools/shared/teamPresets";
import { useNavigate } from "@tanstack/react-router";
import { msg, part, plural } from "gt-react";
import { useRef } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { startFanoutThread } from "~/lib/fanoutThreadStart";
import { newMessageId, randomUUID } from "~/lib/utils";
import { readyTeamLaunchMembers } from "~/lib/teamPresetLaunch";
import { readEnvironmentThreadGroupsEnabled } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ensureWorktreeLayoutApproved } from "~/worktreeLayoutApproval";

export interface TeamPresetLaunchResult {
  readonly startedMemberIds: ReadonlyArray<TeamPresetMemberId>;
  readonly failedMemberIds: ReadonlyArray<TeamPresetMemberId>;
  readonly startedCount: number;
  readonly failedCount: number;
}

const emptyLaunchResult: TeamPresetLaunchResult = {
  startedMemberIds: [],
  failedMemberIds: [],
  startedCount: 0,
  failedCount: 0,
};

export function useTeamPresetLaunch(input: {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject;
  readonly baseBranch: string | null;
  readonly startFromOrigin: boolean;
}) {
  const navigate = useNavigate();
  const uncertainSubmissionsRef = useRef(new Map<string, ThreadId>());
  const teamGroupRef = useRef<{ readonly presetId: string; readonly id: string } | null>(null);
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  return async (launch: {
    readonly preset: TeamPreset;
    readonly resolution: TeamPresetResolution;
    readonly prompt: string;
    readonly skipMemberIds?: ReadonlyArray<TeamPresetMemberId>;
  }): Promise<TeamPresetLaunchResult> => {
    const members = readyTeamLaunchMembers(launch);
    if (members.length === 0) return emptyLaunchResult;
    const baseBranch =
      input.baseBranch !== null && input.baseBranch.trim().length > 0 ? input.baseBranch : null;
    if (baseBranch !== null) {
      const layoutApproval = await ensureWorktreeLayoutApproved({
        environmentId: input.environmentId,
        projectId: input.project.id,
        projectTitle: input.project.title,
      });
      if (layoutApproval.status === "cancelled") return emptyLaunchResult;
      if (layoutApproval.status === "blocked") {
        toastManager.add({ type: "error", title: layoutApproval.message });
        return emptyLaunchResult;
      }
    }
    const createdAt = new Date().toISOString();
    const groupsEnabled = readEnvironmentThreadGroupsEnabled(input.environmentId);
    const retainedGroup = teamGroupRef.current;
    const groupId = groupsEnabled
      ? retainedGroup?.presetId === launch.preset.id
        ? retainedGroup.id
        : `team-${randomUUID()}`
      : undefined;
    teamGroupRef.current =
      groupId === undefined ? null : { presetId: launch.preset.id, id: groupId };
    const group = groupId === undefined ? undefined : { id: groupId, name: launch.preset.name };
    const startedMemberIds: TeamPresetMemberId[] = [];
    const failedMemberIds: TeamPresetMemberId[] = [];

    await Promise.all(
      members.map(async (member) => {
        const retryKey = JSON.stringify([
          input.environmentId,
          input.project.id,
          launch.preset.id,
          member.memberId,
          member.title,
          launch.prompt,
        ]);
        const started = await startFanoutThread({
          retryKey,
          model: member.member.name,
          uncertainSubmissions: uncertainSubmissionsRef.current,
          start: (threadId) =>
            startThreadTurn({
              environmentId: input.environmentId,
              input: {
                threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user",
                  attachments: [],
                  text: launch.prompt,
                  context: mergeTeamMemberContext(undefined, {
                    preset: launch.preset,
                    member: member.member,
                  }),
                },
                modelSelection: member.modelSelection,
                executionProfileId: member.profileId,
                runtimeMode: member.runtimeMode,
                interactionMode: member.interactionMode,
                createdAt,
                bootstrap: {
                  createThread: {
                    projectId: input.project.id,
                    title: member.title,
                    modelSelection: member.modelSelection,
                    executionProfileId: member.profileId,
                    runtimeMode: member.runtimeMode,
                    interactionMode: member.interactionMode,
                    branch: baseBranch,
                    worktreePath: null,
                    createdAt,
                    ...(group === undefined ? {} : { group }),
                  },
                  ...(baseBranch === null
                    ? {}
                    : {
                        prepareWorktree: {
                          requireWorktree: true,
                          projectCwd: input.project.workspaceRoot,
                          baseBranch,
                          startFromOrigin: input.startFromOrigin,
                        },
                      }),
                  runSetupScript: true,
                },
              },
            }),
          openThread: (threadId) =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(input.environmentId, threadId)),
            }),
        });
        if (started) startedMemberIds.push(member.memberId);
        else failedMemberIds.push(member.memberId);
      }),
    );

    const startedCount = startedMemberIds.length;
    const failedCount = failedMemberIds.length;
    const completedMemberIds = new Set([...(launch.skipMemberIds ?? []), ...startedMemberIds]);
    if (launch.resolution.members.every((member) => completedMemberIds.has(member.member.id))) {
      teamGroupRef.current = null;
    }
    if (startedCount > 0) {
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: m(
            msg`${plural(
              { count: startedCount },
              {
                one: part`Started ${{ count: startedCount }} thread in background`,
                other: part`Started ${{ count: startedCount }} threads in background`,
              },
            )}`,
          ),
        }),
      );
    }
    return {
      startedMemberIds,
      failedMemberIds,
      startedCount,
      failedCount,
    };
  };
}
