import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { colors, contrastPairs, contrastRatio } from "../tokens";

const root = path.resolve(__dirname, "../..");
const globalsCss = readFileSync(path.join(root, "app/globals.css"), "utf8");
const tokensCss = readFileSync(path.join(root, "design/tokens.css"), "utf8");

/** Pull `--name: value;` declarations out of the first block matching `selector`. */
function declarations(css: string, selector: RegExp): Record<string, string> {
  const block = css.match(new RegExp(selector.source + String.raw`\s*\{([^}]*)\}`));
  if (!block) throw new Error(`No block for ${selector}`);
  const out: Record<string, string> = {};
  for (const m of block[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

describe("design tokens", () => {
  it("dark theme in tokens.ts matches globals.css and tokens.css", () => {
    const actual = {
      ...declarations(globalsCss, /:root/),
      ...declarations(tokensCss, /:root/),
    };
    for (const [name, value] of Object.entries(colors.dark)) {
      expect(actual[name], `--${name}`).toBe(value);
    }
  });

  it("light theme in tokens.ts matches tokens.css", () => {
    const actual = declarations(tokensCss, /\.light/);
    for (const [name, value] of Object.entries(colors.light)) {
      expect(actual[name], `--${name}`).toBe(value);
    }
  });

  it("light theme overrides every token the dark theme defines", () => {
    expect(Object.keys(colors.light).sort()).toEqual(Object.keys(colors.dark).sort());
  });

  for (const theme of ["dark", "light"] as const) {
    for (const [fg, bg, min] of contrastPairs) {
      it(`${theme}: ${fg} on ${bg} is at least ${min}:1`, () => {
        const ratio = contrastRatio(colors[theme][fg], colors[theme][bg]);
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
      });
    }
  }
});
