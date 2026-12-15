import { cn } from "~/lib/utils";
import styles from "./NexusMark.module.css";

export function NexusMark({
  className,
  markClassName,
}: {
  readonly className?: string | undefined;
  readonly markClassName?: string | undefined;
}) {
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)}>
      <svg
        aria-hidden="true"
        className={cn("size-5 shrink-0", markClassName)}
        viewBox="0 0 24 24"
        fill="none"
      >
        <path d="M2 2H7.2V22H2V2Z" fill="currentColor" />
        <path d="M16.8 2H22V22H16.8V2Z" fill="currentColor" />
        <path d="M6.2 2H12.2L17.8 22H11.8L6.2 2Z" className={styles.accent} />
      </svg>
    </span>
  );
}
