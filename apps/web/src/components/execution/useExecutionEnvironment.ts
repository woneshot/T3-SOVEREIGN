import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "~/state/environments";
import { useEnvironmentsWithScope } from "~/state/session";

export interface ExecutionEnvironmentSelection {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly environmentId: EnvironmentId | null;
  readonly isReady: boolean;
  readonly selectEnvironment: (environmentId: EnvironmentId) => void;
}

export function useExecutionEnvironment(): ExecutionEnvironmentSelection {
  const { isReady, environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [selectedId, setSelectedId] = useState<EnvironmentId | null>(null);
  const connected = environments.filter((environment) =>
    connectedIds.includes(environment.environmentId),
  );
  const scopedIds = useEnvironmentsWithScope(connected, AuthOrchestrationReadScope);
  const eligible = connected.filter((environment) => scopedIds.has(environment.environmentId));
  const selected =
    eligible.find((environment) => environment.environmentId === selectedId) ??
    eligible.find((environment) => environment.environmentId === primaryEnvironmentId) ??
    eligible[0] ??
    null;

  return {
    environments: eligible,
    environmentId: selected?.environmentId ?? null,
    isReady,
    selectEnvironment: setSelectedId,
  };
}
