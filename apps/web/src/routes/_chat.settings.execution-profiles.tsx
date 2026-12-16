import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { ExecutionProfilesSettings } from "../components/settings/ExecutionProfilesSettings";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

function SettingsExecutionProfilesRoute() {
  const { environment, scope } = useSettingsScope();
  const gt = useGT();
  if (!environment) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? gt`Reconnect ${{ label: scope.label }} to configure execution profiles.`
          : gt`Connect an environment to configure execution profiles.`}
      </p>
    );
  }
  return <ExecutionProfilesSettings environmentId={environment.environmentId} />;
}

export const Route = createFileRoute("/_chat/settings/execution-profiles")({
  validateSearch: (raw: Record<string, unknown>): { environmentId?: EnvironmentId } => {
    const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
    return environmentId ? { environmentId } : {};
  },
  component: SettingsExecutionProfilesRoute,
});
