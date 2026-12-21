import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useAppRouteModalCloseGuard } from "../appRouteModalCloseGuard";

export function confirmDiscardSettingsChanges(message: string): Promise<boolean> {
  return requestConfirmDialog(message, { variant: "destructive" }) ?? Promise.resolve(false);
}

export function useUnsavedSettingsGuard(dirty: boolean) {
  const gt = useGT();
  const allowNextNavigation = useRef(false);
  const confirmLeave = () =>
    confirmDiscardSettingsChanges(gt`Leave without saving? Your changes will be lost.`);
  useAppRouteModalCloseGuard(
    dirty
      ? async () => {
          const confirmed = await confirmLeave();
          if (confirmed) allowNextNavigation.current = true;
          return confirmed;
        }
      : null,
  );
  useBlocker({
    shouldBlockFn: async () => {
      if (!dirty) return false;
      if (allowNextNavigation.current) {
        allowNextNavigation.current = false;
        return false;
      }
      return !(await confirmLeave());
    },
    enableBeforeUnload: () => dirty,
  });
}
