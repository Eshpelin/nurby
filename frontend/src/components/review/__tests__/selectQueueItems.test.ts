import { describe, expect, it } from "vitest";
import { QUEUE_PREVIEW_LIMIT, selectQueueItems } from "../ReviewQueue";

const item = (id: string, unread: boolean, source_id = id) => ({ id, unread, source_id });

describe("selectQueueItems", () => {
  const items = [
    ...Array.from({ length: 8 }, (_, i) => item(`a${i}`, true)),
    ...Array.from({ length: 12 }, (_, i) => item(`h${i}`, false)),
  ];

  it("collapsed: only what needs attention, capped", () => {
    const shown = selectQueueItems(items, false);
    expect(shown).toHaveLength(QUEUE_PREVIEW_LIMIT);
    expect(shown.every((i) => i.unread)).toBe(true);
  });

  it("expanded: everything, history included", () => {
    expect(selectQueueItems(items, true)).toHaveLength(20);
  });

  it("collapsed with nothing to attend to: empty, not history", () => {
    expect(selectQueueItems([item("h", false)], false)).toEqual([]);
  });

  it("keeps a focused item visible even if it is history or past the cap", () => {
    const shown = selectQueueItems(items, false, "h3");
    expect(shown[0].id).toBe("h3");
    const byEventId = selectQueueItems([item("x", false, "evt-1"), ...items], false, "evt-1");
    expect(byEventId[0].id).toBe("x");
  });
});
