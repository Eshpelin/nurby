import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SafeImage } from "../SafeImage";

describe("SafeImage", () => {
  it("renders the image normally", () => {
    render(<SafeImage src="/a.jpg" alt="Front door" className="h-10 w-10" />);
    expect(screen.getByAltText("Front door")).toBeTruthy();
  });

  it("falls back to an unavailable tile, not alt text, when the file is gone", () => {
    render(<SafeImage src="/gone.jpg" alt="Recurring sample" className="h-10 w-10" />);
    fireEvent.error(screen.getByAltText("Recurring sample"));
    expect(screen.queryByAltText("Recurring sample")).toBeNull();
    const tile = screen.getByRole("img", { name: "Recurring sample (unavailable)" });
    expect(tile.className).toContain("h-10 w-10");
  });

  it("tries again when the source changes", () => {
    const { rerender } = render(<SafeImage src="/gone.jpg" alt="x" />);
    fireEvent.error(screen.getByAltText("x"));
    rerender(<SafeImage src="/other.jpg" alt="x" />);
    expect(screen.getByAltText("x").getAttribute("src")).toBe("/other.jpg");
  });

  it("shows the tile when there is no src at all", () => {
    render(<SafeImage alt="nothing" />);
    expect(screen.getByRole("img", { name: "nothing (unavailable)" })).toBeTruthy();
  });
});
