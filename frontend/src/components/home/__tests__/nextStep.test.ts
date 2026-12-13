import { describe, expect, it } from "vitest";
import { pickNextStep, type NextStepInput } from "../nextStep";

const base: NextStepInput = { isAdmin: true, camerasLoaded: true, cameraCount: 2, hasRule: true, hasAiProvider: true };

describe("pickNextStep", () => {
  it("is quiet when everything is set up", () => {
    expect(pickNextStep(base)).toBeNull();
  });
  it("asks for a camera first", () => {
    expect(pickNextStep({ ...base, cameraCount: 0, hasRule: false, hasAiProvider: false })).toBe("camera");
  });
  it("then a rule, then an AI provider", () => {
    expect(pickNextStep({ ...base, hasRule: false, hasAiProvider: false })).toBe("rule");
    expect(pickNextStep({ ...base, hasAiProvider: false })).toBe("ai");
  });
  it("never nags before the answer is known", () => {
    expect(pickNextStep({ ...base, camerasLoaded: false, cameraCount: 0 })).toBeNull();
    expect(pickNextStep({ ...base, hasRule: null, hasAiProvider: null })).toBeNull();
  });
  it("shows nothing to non-admins", () => {
    expect(pickNextStep({ ...base, isAdmin: false, cameraCount: 0 })).toBeNull();
  });
});
