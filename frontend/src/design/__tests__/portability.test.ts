import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "__tests__") return [];
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

/**
 * The marketing site (nurby.ai) reuses this folder. Keep it free of app-only
 * code so it can be copied or synced as-is.
 */
describe("design library portability", () => {
  const sources = files(root).filter((f) => /\.(ts|tsx)$/.test(f));

  it("finds the source files it is meant to guard", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  for (const file of sources) {
    it(`${path.relative(root, file)} imports only react, relative paths or sibling design files`, () => {
      const src = readFileSync(file, "utf8");
      const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
      for (const spec of specs) {
        const ok = spec === "react" || spec === "react-dom" || spec.startsWith(".") || spec.startsWith("node:");
        expect(ok, `${spec} is not portable`).toBe(true);
      }
    });
  }

  it("tokens.css is plain CSS: no Tailwind directives or app imports", () => {
    const css = readFileSync(path.join(root, "tokens.css"), "utf8");
    expect(css).not.toMatch(/^@(theme|import|tailwind|apply|source|utility)/m);
  });
});
