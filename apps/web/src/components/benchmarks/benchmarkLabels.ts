import type {
  BenchmarkAttemptStatus,
  BenchmarkExecutionStatus,
  BenchmarkRunStatus,
  BenchmarkVerificationStatus,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export type BadgeTone =
  | "default"
  | "error"
  | "info"
  | "outline"
  | "secondary"
  | "success"
  | "warning";

export const BENCHMARK_RUN_STATUS_LABELS: Record<BenchmarkRunStatus, string | Msg> = {
  queued: msg("Queued"),
  running: msg("Running"),
  cancelling: msg("Cancelling"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  interrupted: msg("Interrupted"),
};

export const BENCHMARK_RUN_STATUS_TONES: Record<BenchmarkRunStatus, BadgeTone> = {
  queued: "secondary",
  running: "info",
  cancelling: "warning",
  completed: "success",
  failed: "error",
  cancelled: "secondary",
  interrupted: "warning",
};

export const BENCHMARK_ATTEMPT_STATUS_LABELS: Record<BenchmarkAttemptStatus, string | Msg> = {
  queued: msg("Queued"),
  running: msg("Running"),
  verifying: msg("Verifying"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  timed_out: msg("Timed out"),
  cancelled: msg("Cancelled"),
  interrupted: msg("Interrupted"),
};

export const BENCHMARK_ATTEMPT_STATUS_TONES: Record<BenchmarkAttemptStatus, BadgeTone> = {
  queued: "secondary",
  running: "info",
  verifying: "info",
  completed: "success",
  failed: "error",
  timed_out: "warning",
  cancelled: "secondary",
  interrupted: "warning",
};

export const BENCHMARK_EXECUTION_STATUS_LABELS: Record<BenchmarkExecutionStatus, string | Msg> = {
  queued: msg("Queued"),
  running: msg("Running"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  timed_out: msg("Timed out"),
  cancelled: msg("Cancelled"),
  interrupted: msg("Interrupted"),
};

export const BENCHMARK_EXECUTION_STATUS_TONES: Record<BenchmarkExecutionStatus, BadgeTone> = {
  queued: "secondary",
  running: "info",
  completed: "success",
  failed: "error",
  timed_out: "warning",
  cancelled: "secondary",
  interrupted: "warning",
};

export const BENCHMARK_VERIFICATION_STATUS_LABELS: Record<
  BenchmarkVerificationStatus,
  string | Msg
> = {
  not_run: msg("Not run"),
  pending: msg("Awaiting review"),
  passed: msg("Passed"),
  failed: msg("Failed"),
  timed_out: msg("Timed out"),
  error: msg("Verification error"),
  skipped: msg("Skipped"),
};

export const BENCHMARK_VERIFICATION_STATUS_TONES: Record<BenchmarkVerificationStatus, BadgeTone> = {
  not_run: "outline",
  pending: "warning",
  passed: "success",
  failed: "error",
  timed_out: "warning",
  error: "error",
  skipped: "secondary",
};

export function isActiveBenchmarkRunStatus(status: BenchmarkRunStatus): boolean {
  return status === "queued" || status === "running" || status === "cancelling";
}

export function isTerminalBenchmarkRunStatus(status: BenchmarkRunStatus): boolean {
  return !isActiveBenchmarkRunStatus(status);
}

export function formatUsd(value: number, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: value > 0 && value < 0.01 ? 6 : 4,
    }).format(value);
  } catch {
    return `$${value.toFixed(4)}`;
  }
}
