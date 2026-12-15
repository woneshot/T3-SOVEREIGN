import { cn } from "~/lib/utils";
import styles from "./NexusMark.module.css";

export function NexusMark({ className }: { readonly className?: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center", styles.mark, className)}
    >
      b
    </span>
  );
}
