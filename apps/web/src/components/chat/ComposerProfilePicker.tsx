import {
  type EnvironmentId,
  type ExecutionProfileId,
  type ProjectId,
  type ServerProvider,
  type UnifiedSettings,
} from "@t3tools/contracts";
import { resolveExecutionProfiles } from "@t3tools/shared/executionProfiles";
import { useNavigate } from "@tanstack/react-router";
import { LayersIcon, Settings2Icon } from "lucide-react";
import { memo } from "react";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { EXECUTION_PROFILE_ROLE_LABELS } from "../executionProfileLabels";
import { firstExecutionProfileDiagnosticText } from "../executionProfileDiagnostics";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl, ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

const CUSTOM_PROFILE_VALUE = "__custom__";
const LEADING_BLOCK_ICON_ONLY_CLASSES =
  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative";

export const ComposerProfilePicker = memo(function ComposerProfilePicker(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  workspaceCwd: string | null;
  providers: ReadonlyArray<ServerProvider>;
  settings: UnifiedSettings;
  selectedProfileId: ExecutionProfileId | null;
  disabled?: boolean;
  compact?: boolean;
  iconOnly?: boolean;
  size?: ComposerControlSize;
  onSelect: (profileId: ExecutionProfileId | null) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.disabled === true);
  const size = props.size ?? "sm";
  const profiles = props.settings.executionProfiles;
  const selectedProfile =
    props.selectedProfileId === null
      ? null
      : (profiles.find((profile) => profile.id === props.selectedProfileId) ?? null);
  if (profiles.length === 0 && selectedProfile === null) return null;

  const resolutions = resolveExecutionProfiles({
    profiles,
    providers: props.providers,
    settings: props.settings,
    projectId: props.projectId,
    cwd: props.workspaceCwd,
  });

  return (
    <div
      data-resting-leading-block="profile"
      data-composer-block-icon-only={props.iconOnly === true ? "true" : "false"}
      className={cn(
        "flex w-max min-w-max shrink-0 items-center gap-1",
        props.iconOnly === true && LEADING_BLOCK_ICON_ONLY_CLASSES,
      )}
    >
      <Menu open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <ComposerControl
                    size={size}
                    className="max-w-40 shrink-0"
                    disabled={props.disabled}
                    aria-label={
                      selectedProfile
                        ? gt`Execution profile: ${{ profile: selectedProfile.name }}`
                        : gt`Execution profile: Custom`
                    }
                  />
                }
              />
            }
          >
            <ComposerControlIcon icon={LayersIcon} size={size} />
            <span
              data-composer-control-label
              className={props.compact ? "sr-only" : "max-w-28 truncate"}
            >
              {selectedProfile ? selectedProfile.name : <T>Custom</T>}
            </span>
          </TooltipTrigger>
          <TooltipPopup side="top">
            {selectedProfile ? selectedProfile.name : <T>Custom</T>}
          </TooltipPopup>
        </Tooltip>
        <MenuPopup
          align="start"
          className="min-w-72 max-w-(--available-width)"
          {...composerFloatingLayerProps}
        >
          <MenuGroup>
            <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
              <T>Execution profile</T>
            </div>
            <MenuRadioGroup
              value={selectedProfile?.id ?? CUSTOM_PROFILE_VALUE}
              onValueChange={(value) => {
                const profile = profiles.find((candidate) => candidate.id === value);
                props.onSelect(profile === undefined ? null : profile.id);
              }}
            >
              <MenuRadioItem value={CUSTOM_PROFILE_VALUE} closeOnClick hideIndicator>
                <span className="flex w-full min-w-0 flex-col">
                  <span>
                    <T>Custom</T>
                  </span>
                  <span className="text-pretty text-muted-foreground/80 text-xs">
                    <T>Use the model and permissions selected in the composer.</T>
                  </span>
                </span>
              </MenuRadioItem>
              {resolutions.map((resolution) => {
                const profile = resolution.profile;
                const unavailable = resolution.status !== "ready";
                return (
                  <MenuRadioItem
                    key={profile.id}
                    value={profile.id}
                    disabled={unavailable}
                    closeOnClick
                    hideIndicator
                  >
                    <span className="flex w-full min-w-0 flex-col">
                      <span className="truncate">{profile.name}</span>
                      <span className="text-pretty text-muted-foreground/80 text-xs">
                        {unavailable
                          ? (firstExecutionProfileDiagnosticText(
                              resolution.reasonDiagnostics,
                              messages,
                            ) ?? resolution.reasons[0])
                          : profile.description ||
                            messages(EXECUTION_PROFILE_ROLE_LABELS[profile.role])}
                      </span>
                    </span>
                  </MenuRadioItem>
                );
              })}
            </MenuRadioGroup>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              void navigate({
                to: "/settings/execution-profiles",
                search: { environmentId: props.environmentId },
              });
            }}
          >
            <Settings2Icon aria-hidden="true" />
            <T>Manage profiles</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
});
