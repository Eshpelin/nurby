import { describe, expect, it } from "vitest";
import { TRIGGER_TYPES } from "../types";
import { COMMON_TRIGGERS, visibleTriggerTypes } from "../TriggerSection";

describe("visibleTriggerTypes", () => {
  it("shows only everyday triggers by default", () => {
    const shown = visibleTriggerTypes(TRIGGER_TYPES, "object_detected", false).map((t) => t.value);
    expect(shown.length).toBeLessThan(TRIGGER_TYPES.length);
    expect(shown).toContain("object_detected");
    expect(shown).not.toContain("speed_over");
  });

  it("shows everything when expanded", () => {
    expect(visibleTriggerTypes(TRIGGER_TYPES, "object_detected", true)).toHaveLength(TRIGGER_TYPES.length);
  });

  it("never hides a specialist trigger that is already selected", () => {
    const all = visibleTriggerTypes(TRIGGER_TYPES, "speed_over", false);
    expect(all).toHaveLength(TRIGGER_TYPES.length);
    expect(all.map((t) => t.value)).toContain("speed_over");
  });

  it("only lists common triggers that exist", () => {
    const known = new Set(TRIGGER_TYPES.map((t) => t.value));
    for (const v of COMMON_TRIGGERS) expect(known.has(v)).toBe(true);
  });
});
