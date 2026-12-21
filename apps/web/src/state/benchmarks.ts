import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const benchmarkEnvironment = {
  upsertSuite: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:upsert-suite",
    tag: WS_METHODS.benchmarksUpsertSuite,
  }),
  deleteSuite: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:delete-suite",
    tag: WS_METHODS.benchmarksDeleteSuite,
  }),
  startRun: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:start-run",
    tag: WS_METHODS.benchmarksStartRun,
  }),
  cancelRun: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:cancel-run",
    tag: WS_METHODS.benchmarksCancelRun,
  }),
  updateAttempt: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:update-attempt",
    tag: WS_METHODS.benchmarksUpdateAttempt,
  }),
  deleteRun: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:benchmarks:delete-run",
    tag: WS_METHODS.benchmarksDeleteRun,
  }),
};
