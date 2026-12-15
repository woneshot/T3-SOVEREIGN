import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const intelligenceEnvironment = {
  inspect: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:intelligence:inspect",
    tag: WS_METHODS.projectIntelligenceInspect,
    staleTimeMs: 10_000,
    idleTtlMs: 5 * 60_000,
  }),
  refresh: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:intelligence:refresh",
    tag: WS_METHODS.projectIntelligenceRefresh,
  }),
  contextPack: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:intelligence:context-pack",
    tag: WS_METHODS.projectIntelligenceContextPack,
    staleTimeMs: 5_000,
    idleTtlMs: 5 * 60_000,
  }),
};
