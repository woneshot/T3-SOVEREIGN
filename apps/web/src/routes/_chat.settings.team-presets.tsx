import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { TeamPresetsSettings } from "../components/settings/TeamPresetsSettings";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

function SettingsTeamPresetsRoute() {
  const { environment, scope } = useSettingsScope();
  const gt = useGT();
  if (!environment) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? gt`Reconnect ${{ label: scope.label }} to configure team presets.`
          : gt`Connect an environment to configure team presets.`}
      </p>
    );
  }
  return <TeamPresetsSettings environmentId={environment.environmentId} />;
}

export const Route = createFileRoute("/_chat/settings/team-presets")({
  validateSearch: (raw: Record<string, unknown>): { environmentId?: EnvironmentId } => {
    const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
    return environmentId ? { environmentId } : {};
  },
  component: SettingsTeamPresetsRoute,
});
