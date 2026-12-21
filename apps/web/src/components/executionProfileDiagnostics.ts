import type { ExecutionProfileDiagnostic } from "@t3tools/shared/executionProfiles";
import type { TeamPresetDiagnostic } from "@t3tools/shared/teamPresets";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

import { runtimeModeConfig } from "./chat/runtimeModeConfig";

function executionProfileDiagnosticText(
  diagnostic: ExecutionProfileDiagnostic,
  resolve: MessageResolver,
): string {
  switch (diagnostic.code) {
    case "execution_profile_missing":
      return resolve(
        msg`Execution profile ${{ profile: diagnostic.profileId }} was not found in this environment.`,
      );
    case "provider_not_registered":
      return resolve(
        msg`Provider instance ${{ instance: diagnostic.instanceId }} is not registered in this environment.`,
      );
    case "provider_disabled_for_project":
      return resolve(
        msg`Provider instance ${{ instance: diagnostic.instanceId }} is disabled for this project.`,
      );
    case "provider_unavailable":
      return (
        diagnostic.detail ??
        resolve(msg`Provider instance ${{ instance: diagnostic.instanceId }} is unavailable.`)
      );
    case "provider_not_installed":
      return resolve(
        msg`Provider instance ${{ instance: diagnostic.instanceId }} is not installed.`,
      );
    case "provider_status":
      return (
        diagnostic.detail ??
        resolve(
          msg`Provider instance ${{ instance: diagnostic.instanceId }} has status ${{ status: diagnostic.status }}.`,
        )
      );
    case "provider_not_authenticated":
      return resolve(
        msg`Provider instance ${{ instance: diagnostic.instanceId }} is not authenticated.`,
      );
    case "model_not_advertised":
      return resolve(
        msg`Model ${{ model: diagnostic.model }} is not advertised by provider ${{ instance: diagnostic.instanceId }}.`,
      );
    case "no_provider_models":
      return resolve(
        msg(
          "No provider with advertised models is available. Configure a provider or pin a model in the profile.",
        ),
      );
    case "no_deepseek_model":
      return resolve(
        msg(
          "No available provider advertises a DeepSeek model. Configure a DeepSeek model or pin one in the profile.",
        ),
      );
    case "reasoning_control_missing":
      return resolve(
        msg(
          "The selected model does not advertise a reasoning control; the backend default is used.",
        ),
      );
    case "reasoning_control_empty":
      return resolve(
        msg`The reasoning control ${{ option: diagnostic.optionId }} has no selectable choices; the backend default is used.`,
      );
    case "option_descriptors_missing":
      return resolve(
        msg(
          "The selected model does not advertise option descriptors; the reasoning preference was not applied.",
        ),
      );
    case "option_mode_omitted":
      return resolve(
        msg`Option ${{ option: diagnostic.optionId }} controls the agent's own mode and was omitted.`,
      );
    case "option_not_advertised":
      return resolve(
        msg`The selected model no longer advertises option ${{ option: diagnostic.optionId }}; it was omitted.`,
      );
    case "option_value_not_accepted": {
      const value = String(diagnostic.value);
      return resolve(
        msg`Option ${{ option: diagnostic.optionId }} does not accept ${{ value }} on this model; it was omitted.`,
      );
    }
    case "runtime_mode_adjusted": {
      const requested = resolve(runtimeModeConfig[diagnostic.requested].label);
      const fallback = resolve(runtimeModeConfig[diagnostic.fallback].label);
      return resolve(
        msg`Provider instance ${{ instance: diagnostic.instanceId }} does not offer runtime mode ${{ requested }}; ${{ fallback }} is used instead.`,
      );
    }
  }
}

function teamPresetDiagnosticText(item: TeamPresetDiagnostic, resolve: MessageResolver): string {
  const message = executionProfileDiagnosticText(item.diagnostic, resolve);
  return resolve(msg`${{ member: item.memberName }}: ${{ message }}`);
}

export function firstExecutionProfileDiagnosticText(
  diagnostics: ReadonlyArray<ExecutionProfileDiagnostic>,
  resolve: MessageResolver = m,
): string | null {
  const first = diagnostics[0];
  return first === undefined ? null : executionProfileDiagnosticText(first, resolve);
}

export function executionProfileDiagnosticTexts(
  diagnostics: ReadonlyArray<ExecutionProfileDiagnostic>,
  resolve: MessageResolver = m,
): ReadonlyArray<string> {
  return diagnostics.map((diagnostic) => executionProfileDiagnosticText(diagnostic, resolve));
}

export function firstTeamPresetDiagnosticText(
  diagnostics: ReadonlyArray<TeamPresetDiagnostic>,
  resolve: MessageResolver = m,
): string | null {
  const first = diagnostics[0];
  return first === undefined ? null : teamPresetDiagnosticText(first, resolve);
}

export function teamPresetDiagnosticTexts(
  diagnostics: ReadonlyArray<TeamPresetDiagnostic>,
  resolve: MessageResolver = m,
): ReadonlyArray<string> {
  return diagnostics.map((item) => teamPresetDiagnosticText(item, resolve));
}
