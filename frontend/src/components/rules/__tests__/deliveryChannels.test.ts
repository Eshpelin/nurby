import { describe, expect, it } from "vitest";
import { ruleDeliveryChannels } from "../types";

describe("ruleDeliveryChannels", () => {
  it("lists delivery actions in order without repeats", () => {
    const rule = { actions: [{ type: "notify" }, { type: "telegram" }, { type: "notify" }, { type: "email" }] };
    expect(ruleDeliveryChannels(rule)).toEqual(["notify", "telegram", "email"]);
  });

  it("leaves out AI steps, which are not delivery", () => {
    expect(ruleDeliveryChannels({ actions: [{ type: "verify" }, { type: "vlm_call" }, { type: "webhook" }] })).toEqual(["webhook"]);
  });

  it("is empty when nothing notifies anyone", () => {
    expect(ruleDeliveryChannels({ actions: [{ type: "verify" }] })).toEqual([]);
    expect(ruleDeliveryChannels({ actions: [] })).toEqual([]);
  });

  it("accepts a single action object", () => {
    expect(ruleDeliveryChannels({ actions: { type: "email" } })).toEqual(["email"]);
  });
});
