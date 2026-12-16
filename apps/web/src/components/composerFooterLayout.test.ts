import { describe, expect, it } from "vite-plus/test";
import { resolveRestingComposerControlsLayout } from "./composerFooterLayout";

describe("progressive composer controls", () => {
  const measurement = {
    gap: 4,
    naturalFixedWidth: 140,
    minimumFixedWidth: 80,
    blockWidths: [80, 140],
    iconOnlyBlockWidths: [40, 60],
    overflowWidth: 24,
  };

  it("settles through fractional label-width changes at each threshold", () => {
    for (const hostWidth of [368, 288, 248]) {
      let previous = resolveRestingComposerControlsLayout({ ...measurement, hostWidth });
      for (let index = 0; index < 10; index += 1) {
        const next = resolveRestingComposerControlsLayout({
          ...measurement,
          hostWidth,
          previous,
          naturalFixedWidth: 140 + (index % 2) * 0.5,
        });
        if (index > 1) expect(next).toEqual(previous);
        previous = next;
      }
    }
  });

  it("compacts leading controls before hiding trailing blocks in overflow", () => {
    const leading = {
      ...measurement,
      naturalFixedWidth: 100,
      minimumFixedWidth: 50,
      leadingBlockWidths: [150],
      iconOnlyLeadingBlockWidths: [32],
      blockWidths: [80],
      iconOnlyBlockWidths: [30],
      overflowWidth: 24,
    };

    expect(resolveRestingComposerControlsLayout({ ...leading, hostWidth: 230 })).toMatchObject({
      leadingIconOnlyCount: 1,
      iconOnlyCount: 0,
      hiddenCount: 0,
    });
    expect(resolveRestingComposerControlsLayout({ ...leading, hostWidth: 180 })).toMatchObject({
      leadingIconOnlyCount: 1,
      iconOnlyCount: 1,
      hiddenCount: 0,
    });
    expect(resolveRestingComposerControlsLayout({ ...leading, hostWidth: 165 })).toMatchObject({
      leadingIconOnlyCount: 1,
      iconOnlyCount: 1,
      hiddenCount: 1,
    });
  });
});
