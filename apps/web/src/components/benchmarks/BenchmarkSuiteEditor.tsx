import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH,
  BENCHMARK_SUITE_TITLE_MAX_LENGTH,
  BENCHMARK_TASK_PROMPT_MAX_LENGTH,
  BENCHMARK_TASK_TITLE_MAX_LENGTH,
  BENCHMARK_TASKS_MAX,
  BENCHMARK_VARIANT_LABEL_MAX_LENGTH,
  BENCHMARK_VARIANTS_MAX,
  BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH,
  BenchmarkSuiteId,
  BenchmarkTaskId,
  BenchmarkVariantId,
  ExecutionProfileId,
  TeamPresetId,
  type BenchmarkSuite,
  type BenchmarkSuiteUpsertInput,
  type ExecutionProfile,
  type ServerProvider,
  type TeamPreset,
  type UnifiedSettings,
} from "@t3tools/contracts";
import { resolveExecutionProfile } from "@t3tools/shared/executionProfiles";
import { resolveTeamPreset } from "@t3tools/shared/teamPresets";
import { CheckIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  firstExecutionProfileDiagnosticText,
  firstTeamPresetDiagnosticText,
} from "~/components/executionProfileDiagnostics";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";

type TaskDraft = {
  readonly id: BenchmarkTaskId;
  readonly title: string;
  readonly prompt: string;
  readonly verificationType: "command" | "manual";
  readonly verificationText: string;
};

type VariantDraft = {
  readonly id: BenchmarkVariantId;
  readonly label: string;
  readonly kind: "executionProfile" | "teamPreset";
  readonly targetId: string;
};

type SuiteDraft = {
  readonly title: string;
  readonly description: string;
  readonly baseRef: string;
  readonly tasks: ReadonlyArray<TaskDraft>;
  readonly variants: ReadonlyArray<VariantDraft>;
};

function nextId(prefix: string, existing: ReadonlyArray<string>): string {
  const ids = new Set(existing);
  let index = existing.length + 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function defaultVariantTarget(
  profiles: ReadonlyArray<ExecutionProfile>,
  teamPresets: ReadonlyArray<TeamPreset>,
): Pick<VariantDraft, "kind" | "targetId"> {
  const profile = profiles[0];
  if (profile !== undefined) return { kind: "executionProfile", targetId: profile.id };
  const preset = teamPresets[0];
  if (preset !== undefined) return { kind: "teamPreset", targetId: preset.id };
  return { kind: "executionProfile", targetId: "" };
}

function draftFromSuite(
  suite: BenchmarkSuite | null,
  profiles: ReadonlyArray<ExecutionProfile>,
  teamPresets: ReadonlyArray<TeamPreset>,
  gt: ReturnType<typeof useGT>,
): SuiteDraft {
  if (suite === null) {
    return {
      title: "",
      description: "",
      baseRef: "HEAD",
      tasks: [
        {
          id: BenchmarkTaskId.make("task-1"),
          title: gt`Task 1`,
          prompt: "",
          verificationType: "command",
          verificationText: "",
        },
      ],
      variants: [
        {
          id: BenchmarkVariantId.make("variant-1"),
          label: gt`Variant 1`,
          ...defaultVariantTarget(profiles, teamPresets),
        },
      ],
    };
  }
  return {
    title: suite.title,
    description: suite.description,
    baseRef: suite.baseRef,
    tasks: suite.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      verificationType: task.verification.type,
      verificationText:
        task.verification.type === "command"
          ? task.verification.command
          : task.verification.instructions,
    })),
    variants: suite.variants.map((variant) => ({
      id: variant.id,
      label: variant.label,
      kind: variant.target.kind,
      targetId:
        variant.target.kind === "executionProfile"
          ? variant.target.executionProfileId
          : variant.target.teamPresetId,
    })),
  };
}

function draftIsValid(
  draft: SuiteDraft,
  profiles: ReadonlyArray<ExecutionProfile>,
  teamPresets: ReadonlyArray<TeamPreset>,
): boolean {
  if (draft.title.trim().length === 0 || draft.baseRef.trim().length === 0) return false;
  if (draft.tasks.length === 0 || draft.tasks.length > BENCHMARK_TASKS_MAX) return false;
  if (draft.variants.length === 0 || draft.variants.length > BENCHMARK_VARIANTS_MAX) return false;
  if (
    draft.tasks.some(
      (task) =>
        task.title.trim().length === 0 ||
        task.prompt.trim().length === 0 ||
        (task.verificationType === "command" && task.verificationText.trim().length === 0),
    )
  ) {
    return false;
  }
  for (const variant of draft.variants) {
    if (variant.label.trim().length === 0 || variant.targetId.length === 0) return false;
    const exists =
      variant.kind === "executionProfile"
        ? profiles.some((profile) => profile.id === variant.targetId)
        : teamPresets.some((preset) => preset.id === variant.targetId);
    if (!exists) return false;
  }
  return true;
}

function VariantResolution(props: {
  readonly variant: VariantDraft;
  readonly project: EnvironmentProject;
  readonly profiles: ReadonlyArray<ExecutionProfile>;
  readonly teamPresets: ReadonlyArray<TeamPreset>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: UnifiedSettings;
}) {
  const gt = useGT();
  const messages = useMessages();
  if (props.variant.kind === "executionProfile") {
    const profile = props.profiles.find((candidate) => candidate.id === props.variant.targetId);
    if (profile === undefined) {
      return (
        <p className="text-2xs text-destructive">
          <T>Select an execution profile.</T>
        </p>
      );
    }
    const resolution = resolveExecutionProfile({
      profile,
      providers: props.providers,
      settings: props.settings,
      projectId: props.project.id,
      cwd: props.project.workspaceRoot,
    });
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-2xs">
        <Badge variant={resolution.status === "ready" ? "success" : "error"} size="sm">
          {resolution.status === "ready" ? <T>Ready</T> : <T>Unavailable</T>}
        </Badge>
        <span className="min-w-0 truncate text-muted-foreground">
          {resolution.status === "ready" && resolution.model !== null
            ? `${resolution.provider?.displayName ?? resolution.provider?.instanceId ?? ""} · ${resolution.model.name}`
            : (firstExecutionProfileDiagnosticText(resolution.reasonDiagnostics, messages) ??
              gt`Profile is unavailable`)}
        </span>
      </div>
    );
  }
  const preset = props.teamPresets.find((candidate) => candidate.id === props.variant.targetId);
  if (preset === undefined) {
    return (
      <p className="text-2xs text-destructive">
        <T>Select a team preset.</T>
      </p>
    );
  }
  const resolution = resolveTeamPreset({
    preset,
    profiles: props.profiles,
    providers: props.providers,
    settings: props.settings,
    projectId: props.project.id,
    cwd: props.project.workspaceRoot,
  });
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-2xs">
      <Badge
        variant={
          resolution.status === "ready"
            ? "success"
            : resolution.status === "partial"
              ? "warning"
              : "error"
        }
        size="sm"
      >
        {resolution.status === "ready" ? (
          <T>Ready</T>
        ) : resolution.status === "partial" ? (
          <T>Partial</T>
        ) : (
          <T>Unavailable</T>
        )}
      </Badge>
      <span className="min-w-0 truncate text-muted-foreground">
        {resolution.status === "ready"
          ? gt`${{ count: resolution.readyMemberCount }} teammates ready`
          : (firstTeamPresetDiagnosticText(resolution.reasonDiagnostics, messages) ??
            gt`No teammate can run`)}
      </span>
    </div>
  );
}

export function BenchmarkSuiteEditor(props: {
  readonly suite: BenchmarkSuite | null;
  readonly project: EnvironmentProject;
  readonly profiles: ReadonlyArray<ExecutionProfile>;
  readonly teamPresets: ReadonlyArray<TeamPreset>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: UnifiedSettings;
  readonly canWrite: boolean;
  readonly saving: boolean;
  readonly onSave: (input: BenchmarkSuiteUpsertInput) => Promise<BenchmarkSuite | null>;
  readonly onDelete: (suiteId: BenchmarkSuiteId) => Promise<void>;
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const gt = useGT();
  const initial = draftFromSuite(props.suite, props.profiles, props.teamPresets, gt);
  const [baseline, setBaseline] = useState<SuiteDraft>(() => initial);
  const [draft, setDraft] = useState<SuiteDraft>(() => initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);

  const commit = (next: SuiteDraft) => {
    setDraft(next);
    props.onDirtyChange(JSON.stringify(next) !== JSON.stringify(baseline));
  };
  const update = (patch: Partial<SuiteDraft>) => commit({ ...draft, ...patch });
  const updateTask = (taskId: BenchmarkTaskId, patch: Partial<TaskDraft>) => {
    commit({
      ...draft,
      tasks: draft.tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task)),
    });
  };
  const updateVariant = (variantId: BenchmarkVariantId, patch: Partial<VariantDraft>) => {
    commit({
      ...draft,
      variants: draft.variants.map((variant) =>
        variant.id === variantId ? { ...variant, ...patch } : variant,
      ),
    });
  };

  const addTask = () => {
    if (!props.canWrite || draft.tasks.length >= BENCHMARK_TASKS_MAX) return;
    const id = nextId(
      "task",
      draft.tasks.map((task) => task.id),
    );
    update({
      tasks: [
        ...draft.tasks,
        {
          id: BenchmarkTaskId.make(id),
          title: gt`Task ${{ index: draft.tasks.length + 1 }}`,
          prompt: "",
          verificationType: "command",
          verificationText: "",
        },
      ],
    });
  };

  const addVariant = () => {
    if (!props.canWrite || draft.variants.length >= BENCHMARK_VARIANTS_MAX) return;
    const id = nextId(
      "variant",
      draft.variants.map((variant) => variant.id),
    );
    update({
      variants: [
        ...draft.variants,
        {
          id: BenchmarkVariantId.make(id),
          label: gt`Variant ${{ index: draft.variants.length + 1 }}`,
          ...defaultVariantTarget(props.profiles, props.teamPresets),
        },
      ],
    });
  };

  const save = async () => {
    if (!props.canWrite || !draftIsValid(draft, props.profiles, props.teamPresets)) return;
    const input: BenchmarkSuiteUpsertInput = {
      ...(props.suite === null ? {} : { suiteId: props.suite.id }),
      projectId: props.project.id,
      title: draft.title.trim(),
      description: draft.description.trim(),
      baseRef: draft.baseRef.trim(),
      tasks: draft.tasks.map((task) => ({
        id: task.id,
        title: task.title.trim(),
        prompt: task.prompt.trim(),
        verification:
          task.verificationType === "command"
            ? { type: "command" as const, command: task.verificationText.trim() }
            : { type: "manual" as const, instructions: task.verificationText.trim() },
      })),
      variants: draft.variants.map((variant) => ({
        id: variant.id,
        label: variant.label.trim(),
        target:
          variant.kind === "executionProfile"
            ? {
                kind: "executionProfile" as const,
                executionProfileId: ExecutionProfileId.make(variant.targetId),
              }
            : {
                kind: "teamPreset" as const,
                teamPresetId: TeamPresetId.make(variant.targetId),
              },
      })),
    };
    const saved = await props.onSave(input);
    if (saved === null) return;
    const next = draftFromSuite(saved, props.profiles, props.teamPresets, gt);
    setBaseline(next);
    setDraft(next);
    props.onDirtyChange(false);
    setConfirmDelete(false);
  };

  const discard = () => {
    const next = draftFromSuite(props.suite, props.profiles, props.teamPresets, gt);
    setBaseline(next);
    setDraft(next);
    props.onDirtyChange(false);
    setConfirmDelete(false);
  };

  const valid = draftIsValid(draft, props.profiles, props.teamPresets);
  const readOnly = !props.canWrite || props.saving;

  return (
    <section className="min-w-0 rounded-lg border border-border bg-background/40">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0">
          <h2 className="text-xs font-medium text-foreground">
            {props.suite === null ? <T>New benchmark suite</T> : draft.title || <T>Edit suite</T>}
          </h2>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            <T>Tasks and variants run from one fixed Git commit.</T>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="xs" variant="ghost" disabled={readOnly || !dirty} onClick={discard}>
            <RotateCcwIcon aria-hidden="true" />
            <T>Discard</T>
          </Button>
          <Button size="xs" disabled={readOnly || !dirty || !valid} onClick={() => void save()}>
            {props.saving ? (
              <Spinner size="xs" aria-hidden="true" />
            ) : (
              <CheckIcon aria-hidden="true" />
            )}
            <T>Save suite</T>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 p-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground">
            <T>Suite title</T>
            <Input
              value={draft.title}
              maxLength={BENCHMARK_SUITE_TITLE_MAX_LENGTH}
              disabled={readOnly}
              placeholder={gt`Fix the checkout flow`}
              onChange={(event) => update({ title: event.currentTarget.value })}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground">
            <T>Base ref</T>
            <Input
              value={draft.baseRef}
              disabled={readOnly}
              placeholder="HEAD"
              onChange={(event) => update({ baseRef: event.currentTarget.value })}
            />
          </label>
        </div>
        <label className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground">
          <T>Description</T>
          <Input
            value={draft.description}
            maxLength={BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH}
            disabled={readOnly}
            placeholder={gt`What this benchmark compares`}
            onChange={(event) => update({ description: event.currentTarget.value })}
          />
        </label>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-foreground">
              <T>Tasks</T>
            </h3>
            <p className="text-2xs text-muted-foreground">
              <T>Each task is repeated for every variant and repeat.</T>
            </p>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={readOnly || draft.tasks.length >= BENCHMARK_TASKS_MAX}
            onClick={addTask}
          >
            <PlusIcon aria-hidden="true" />
            <T>Add task</T>
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          {draft.tasks.map((task, index) => (
            <div
              key={task.id}
              className="rounded-md border border-border/80 bg-background/60 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  <T>Task</T> {index + 1}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Remove task`}
                  disabled={readOnly || draft.tasks.length <= 1}
                  onClick={() =>
                    update({ tasks: draft.tasks.filter((candidate) => candidate.id !== task.id) })
                  }
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              </div>
              <div className="mt-2 grid gap-2">
                <Input
                  aria-label={gt`Task title`}
                  value={task.title}
                  maxLength={BENCHMARK_TASK_TITLE_MAX_LENGTH}
                  disabled={readOnly}
                  placeholder={gt`Task title`}
                  onChange={(event) => updateTask(task.id, { title: event.currentTarget.value })}
                />
                <Textarea
                  aria-label={gt`Task prompt`}
                  value={task.prompt}
                  rows={3}
                  maxLength={BENCHMARK_TASK_PROMPT_MAX_LENGTH}
                  disabled={readOnly}
                  placeholder={gt`Describe the exact outcome the agent must achieve.`}
                  onChange={(event) => updateTask(task.id, { prompt: event.currentTarget.value })}
                />
                <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <Select
                    value={task.verificationType}
                    disabled={readOnly}
                    onValueChange={(value) => {
                      if (value === "command" || value === "manual") {
                        updateTask(task.id, { verificationType: value });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Verification type`}>
                      <SelectValue>
                        {(value: string) =>
                          value === "manual" ? gt`Manual review` : gt`Command check`
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="start">
                      <SelectItem value="command">{gt`Command check`}</SelectItem>
                      <SelectItem value="manual">{gt`Manual review`}</SelectItem>
                    </SelectPopup>
                  </Select>
                  {task.verificationType === "command" ? (
                    <Input
                      aria-label={gt`Verification command`}
                      value={task.verificationText}
                      maxLength={BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH}
                      disabled={readOnly}
                      placeholder={gt`npm test -- --run`}
                      onChange={(event) =>
                        updateTask(task.id, { verificationText: event.currentTarget.value })
                      }
                    />
                  ) : (
                    <Textarea
                      aria-label={gt`Manual verification instructions`}
                      value={task.verificationText}
                      rows={2}
                      maxLength={BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH}
                      disabled={readOnly}
                      placeholder={gt`What should a reviewer check?`}
                      onChange={(event) =>
                        updateTask(task.id, { verificationText: event.currentTarget.value })
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-foreground">
              <T>Variants</T>
            </h3>
            <p className="text-2xs text-muted-foreground">
              <T>Compare execution profiles or team presets on the same task.</T>
            </p>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={readOnly || draft.variants.length >= BENCHMARK_VARIANTS_MAX}
            onClick={addVariant}
          >
            <PlusIcon aria-hidden="true" />
            <T>Add variant</T>
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          {draft.variants.map((variant, index) => (
            <div
              key={variant.id}
              className="rounded-md border border-border/80 bg-background/60 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  <T>Variant</T> {index + 1}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Remove variant`}
                  disabled={readOnly || draft.variants.length <= 1}
                  onClick={() =>
                    update({
                      variants: draft.variants.filter((candidate) => candidate.id !== variant.id),
                    })
                  }
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1fr)]">
                <Input
                  aria-label={gt`Variant label`}
                  value={variant.label}
                  maxLength={BENCHMARK_VARIANT_LABEL_MAX_LENGTH}
                  disabled={readOnly}
                  placeholder={gt`Variant label`}
                  onChange={(event) =>
                    updateVariant(variant.id, { label: event.currentTarget.value })
                  }
                />
                <Select
                  value={variant.kind}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    if (value !== "executionProfile" && value !== "teamPreset") return;
                    const firstTarget =
                      value === "executionProfile"
                        ? props.profiles[0]?.id
                        : props.teamPresets[0]?.id;
                    updateVariant(variant.id, { kind: value, targetId: firstTarget ?? "" });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Variant kind`}>
                    <SelectValue>
                      {(value: string) =>
                        value === "teamPreset" ? gt`Team preset` : gt`Execution profile`
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start">
                    <SelectItem value="executionProfile">{gt`Execution profile`}</SelectItem>
                    <SelectItem value="teamPreset">{gt`Team preset`}</SelectItem>
                  </SelectPopup>
                </Select>
                <Select
                  value={variant.targetId}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    if (value !== null) updateVariant(variant.id, { targetId: value });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Variant target`}>
                    <SelectValue>
                      {(value: string) =>
                        variant.kind === "executionProfile"
                          ? (props.profiles.find((profile) => profile.id === value)?.name ??
                            gt`Select profile`)
                          : (props.teamPresets.find((preset) => preset.id === value)?.name ??
                            gt`Select team preset`)
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start">
                    {variant.kind === "executionProfile"
                      ? props.profiles.map((profile) => (
                          <SelectItem key={profile.id} value={profile.id}>
                            {profile.name}
                          </SelectItem>
                        ))
                      : props.teamPresets.map((preset) => (
                          <SelectItem key={preset.id} value={preset.id}>
                            {preset.name}
                          </SelectItem>
                        ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="mt-2">
                <VariantResolution
                  variant={variant}
                  project={props.project}
                  profiles={props.profiles}
                  teamPresets={props.teamPresets}
                  providers={props.providers}
                  settings={props.settings}
                />
              </div>
            </div>
          ))}
        </div>

        {props.suite === null ? null : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="min-w-0 text-2xs text-muted-foreground">
              <T>Deleting a suite keeps its completed run history.</T>
            </div>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  <T>Cancel</T>
                </Button>
                <Button
                  size="xs"
                  variant="destructive"
                  disabled={readOnly}
                  onClick={() => {
                    setConfirmDelete(false);
                    void props.onDelete(props.suite!.id);
                  }}
                >
                  <T>Delete suite</T>
                </Button>
              </div>
            ) : (
              <Button
                size="xs"
                variant="outline"
                disabled={readOnly}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2Icon aria-hidden="true" />
                <T>Delete suite</T>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
