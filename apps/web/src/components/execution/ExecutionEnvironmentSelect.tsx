import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

export function ExecutionEnvironmentSelect(props: {
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly environmentId: EnvironmentId | null;
  readonly onSelect: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  if (props.environments.length === 0) return null;
  if (props.environments.length === 1) {
    return (
      <span className="max-w-40 truncate text-xs text-muted-foreground">
        {props.environments[0]!.label}
      </span>
    );
  }
  return (
    <Select
      value={props.environmentId}
      onValueChange={(value) => {
        if (typeof value === "string" && value.length > 0) {
          props.onSelect(value as EnvironmentId);
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Environment`} className="w-40">
        <SelectValue>
          {(value: string) =>
            props.environments.find((environment) => environment.environmentId === value)?.label ??
            gt`Select environment`
          }
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.environments.map((environment) => (
          <SelectItem key={environment.environmentId} value={environment.environmentId}>
            {environment.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
