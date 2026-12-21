import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE benchmark_suites (
      suite_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      base_ref TEXT NOT NULL,
      task_count INTEGER NOT NULL,
      variant_count INTEGER NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX benchmark_suites_project_idx ON benchmark_suites(project_id, updated_at)`;
  yield* sql`
    CREATE TABLE benchmark_runs (
      run_id TEXT PRIMARY KEY,
      suite_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      suite_title TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL,
      base_ref TEXT NOT NULL,
      base_commit TEXT,
      repeats INTEGER NOT NULL,
      attempt_count INTEGER NOT NULL,
      thread_count INTEGER NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      error TEXT
    )
  `;
  yield* sql`CREATE INDEX benchmark_runs_project_idx ON benchmark_runs(project_id, created_at)`;
  yield* sql`CREATE INDEX benchmark_runs_suite_idx ON benchmark_runs(suite_id, created_at)`;
  yield* sql`
    CREATE INDEX benchmark_runs_active_idx ON benchmark_runs(status)
    WHERE status IN ('queued', 'running', 'cancelling')
  `;
  yield* sql`
    CREATE TABLE benchmark_attempts (
      attempt_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      variant_id TEXT NOT NULL,
      repeat_index INTEGER NOT NULL,
      ordinal INTEGER NOT NULL,
      status TEXT NOT NULL,
      verification_status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX benchmark_attempts_run_idx ON benchmark_attempts(run_id, ordinal)
  `;
});
