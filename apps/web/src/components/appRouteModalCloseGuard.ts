import { createContext, useContext, useEffect, type RefObject } from "react";

export const AppRouteModalCloseGuardContext = createContext<RefObject<
  (() => Promise<boolean>) | null
> | null>(null);

export function useAppRouteModalCloseGuard(guard: (() => Promise<boolean>) | null) {
  const closeGuardRef = useContext(AppRouteModalCloseGuardContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the modal asks this coordinator when its own close button, Esc, or backdrop is used
  useEffect(() => {
    if (closeGuardRef === null) return;
    closeGuardRef.current = guard;
    return () => {
      if (closeGuardRef.current === guard) closeGuardRef.current = null;
    };
  }, [closeGuardRef, guard]);
}
