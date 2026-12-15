import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { msg, T, useGT, useMessages } from "gt-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";

import styles from "./NexusContextMeter.module.css";

export function NexusContextMeter({
  usage,
  className,
}: {
  readonly usage: ContextWindowSnapshot | null;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const unavailable = messages(msg("n/a"));
  const maxTokens =
    usage?.maxTokens != null && Number.isFinite(usage.maxTokens) && usage.maxTokens > 0
      ? usage.maxTokens
      : null;
  const usedTokens =
    usage !== null && Number.isFinite(usage.usedTokens)
      ? formatContextWindowTokens(usage.usedTokens, locale)
      : null;
  const usedPercent =
    usage !== null && usage.usedPercentage !== null && Number.isFinite(usage.usedPercentage)
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const fraction =
    usage === null
      ? 0
      : usedPercent !== null
        ? Math.max(0, Math.min(1, usedPercent / 100))
        : maxTokens !== null && usage.usedTokens > 0
          ? Math.max(0, Math.min(1, usage.usedTokens / maxTokens))
          : 0;
  const tone =
    usage === null
      ? "unavailable"
      : usedPercent !== null && usedPercent >= 90
        ? "critical"
        : usedPercent !== null && usedPercent >= 80
          ? "warning"
          : "normal";
  const valueText =
    usage === null
      ? unavailable
      : usedPercent !== null
        ? `${usedPercent}%`
        : (usedTokens ?? unavailable);
  const ariaLabel =
    usage === null
      ? gt`Context usage unavailable`
      : usedPercent !== null
        ? gt`Context: ${{ used: usedPercent }}% used`
        : gt`Context: ${{ usedTokens: usedTokens ?? "0" }} tokens used`;
  const tokenDetail =
    usage !== null && maxTokens !== null && usedTokens !== null
      ? gt`${{ used: usedTokens }} / ${{ max: formatContextWindowTokens(maxTokens, locale) }}`
      : null;
  const inputDetail =
    usage?.inputTokens != null
      ? usage.cachedInputTokens != null && usage.cachedInputTokens > 0
        ? gt`Input: ${{ tokens: usage.inputTokens.toLocaleString(locale) }}, ${{ cached: usage.cachedInputTokens.toLocaleString(locale) }} cached`
        : gt`Input: ${{ tokens: usage.inputTokens.toLocaleString(locale) }}`
      : null;
  const outputDetail =
    usage?.outputTokens != null
      ? gt`Output: ${{ tokens: usage.outputTokens.toLocaleString(locale) }}`
      : null;
  const tick =
    usage !== null &&
    maxTokens !== null &&
    usage.autoCompactThreshold != null &&
    usage.autoCompactThreshold > 0 &&
    usage.autoCompactThreshold < maxTokens
      ? (usage.autoCompactThreshold / maxTokens) * 100
      : null;

  return (
    <SharedTooltipTrigger
      render={
        <div
          aria-label={ariaLabel}
          className={cn(styles.meter, className)}
          data-nexus-context-meter=""
          data-tone={tone}
          role="status"
          tabIndex={0}
        />
      }
      label={
        <span className={styles.tooltip}>
          <span className={styles.tooltipTitle}>{ariaLabel}</span>
          {tokenDetail ? <span className={styles.tooltipDetail}>{tokenDetail}</span> : null}
          {inputDetail ? <span className={styles.tooltipDetail}>{inputDetail}</span> : null}
          {outputDetail ? <span className={styles.tooltipDetail}>{outputDetail}</span> : null}
          {usage === null ? (
            <span className={styles.tooltipDetail}>
              <T>No context usage reported yet.</T>
            </span>
          ) : null}
        </span>
      }
      side="bottom"
    >
      <span className={styles.label}>
        <T>Context</T>
      </span>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.fill} style={{ transform: `scaleX(${fraction})` }} />
        {tick !== null ? (
          <span className={styles.tick} style={{ insetInlineStart: `${tick}%` }} />
        ) : null}
      </span>
      <span className={cn(styles.value, tone === "unavailable" && styles.valueUnavailable)}>
        {valueText}
      </span>
    </SharedTooltipTrigger>
  );
}
