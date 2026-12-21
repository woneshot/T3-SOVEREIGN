import { useSyncExternalStore } from "react";

import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";

export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeDocumentActivity,
    () => getDocumentActivity().visible,
    () => true,
  );
}
