/**
 * Typed mirror of the color tokens in tokens.css and globals.css.
 * Used by tests (contrast, parity) and by the /design showcase. Components
 * never import values from here: they use the Tailwind utilities.
 */

export type ThemeName = "dark" | "light";

/** HSL triplets exactly as written in CSS: "h s% l%". */
export const colors: Record<ThemeName, Record<string, string>> = {
  dark: {
    background: "0 0% 7.5%",
    foreground: "0 0% 98%",
    card: "0 0% 9%",
    "card-elevated": "0 0% 11%",
    border: "0 0% 18%",
    "border-subtle": "0 0% 14%",
    muted: "0 0% 18%",
    "muted-foreground": "0 0% 72%",
    accent: "142 71% 45%",
    "accent-foreground": "0 0% 98%",
    danger: "0 72% 51%",
    warning: "38 92% 50%",
    success: "142 71% 45%",
    info: "199 89% 48%",
    "on-accent": "0 0% 5%",
    "on-danger": "0 0% 98%",
    "on-warning": "0 0% 5%",
    "on-success": "0 0% 5%",
    "on-info": "0 0% 5%",
    "accent-text": "142 69% 58%",
    "danger-text": "0 91% 71%",
    "warning-text": "43 96% 56%",
    "success-text": "142 69% 58%",
    "info-text": "199 95% 74%",
    ring: "142 71% 45%",
  },
  light: {
    background: "0 0% 98%",
    foreground: "0 0% 9%",
    card: "0 0% 100%",
    "card-elevated": "0 0% 100%",
    border: "0 0% 86%",
    "border-subtle": "0 0% 92%",
    muted: "0 0% 94%",
    "muted-foreground": "0 0% 38%",
    accent: "142 72% 29%",
    "accent-foreground": "0 0% 100%",
    danger: "0 72% 45%",
    warning: "38 92% 50%",
    success: "142 72% 29%",
    info: "201 90% 34%",
    "on-accent": "0 0% 100%",
    "on-danger": "0 0% 100%",
    "on-warning": "0 0% 9%",
    "on-success": "0 0% 100%",
    "on-info": "0 0% 100%",
    "accent-text": "142 72% 24%",
    "danger-text": "0 72% 38%",
    "warning-text": "30 90% 29%",
    "success-text": "142 72% 24%",
    "info-text": "201 90% 28%",
    ring: "142 72% 29%",
  },
};

/**
 * Pairs that must stay readable. [foreground, background, minimum ratio].
 * 4.5 is WCAG AA for body text; 3 is AA for large text and UI boundaries.
 */
export const contrastPairs: ReadonlyArray<readonly [string, string, number]> = [
  ["foreground", "background", 4.5],
  ["foreground", "card", 4.5],
  ["muted-foreground", "background", 4.5],
  ["muted-foreground", "card", 4.5],
  ["muted-foreground", "muted", 4.5],
  ["on-accent", "accent", 4.5],
  ["on-danger", "danger", 4.5],
  ["on-warning", "warning", 4.5],
  ["on-success", "success", 4.5],
  ["on-info", "info", 4.5],
  ["accent-text", "background", 4.5],
  ["danger-text", "background", 4.5],
  ["warning-text", "background", 4.5],
  ["success-text", "background", 4.5],
  ["info-text", "background", 4.5],
  ["accent-text", "card", 4.5],
  ["danger-text", "card", 4.5],
  ["warning-text", "card", 4.5],
  ["info-text", "card", 4.5],
  ["ring", "background", 3],
];

export function parseHsl(triplet: string): [number, number, number] {
  const m = triplet.match(/^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/);
  if (!m) throw new Error(`Bad HSL triplet: ${triplet}`);
  return [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100];
}

export function hslToRgb(triplet: string): [number, number, number] {
  const [h, s, l] = parseHsl(triplet);
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function luminance(triplet: string): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hslToRgb(triplet).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fg: string, bg: string): number {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
