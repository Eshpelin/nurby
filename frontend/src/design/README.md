# Nurby design library

One set of tokens and components so screens look and behave the same way.
Live preview of everything below: run the frontend in dev and open `/design`
(it returns 404 in production builds).

```
design/
  tokens.css   ALL color tokens (dark default + .light), layers, shadows, motion.
               Plain CSS variables, no framework. The single source of truth.
  theme.css    Tailwind v4 bridge: utilities (bg-accent, text-caption ...) + helpers
  tokens.ts    typed mirror of the colors, plus contrast math (tests, showcase)
  cn.ts        class-name joiner
  ui/          components (react only, no app imports)
  showcase/    style-guide sections and a full <Showcase /> page body
  index.ts     import everything from "@/design"
```

```tsx
import { Button, Dialog, Field, Input, Badge } from "@/design";
```

## Rules

1. **Use a library component before writing markup.** No new hand-rolled
   `<button>`, modal overlay, input or status pill. If a component can't do
   what you need, extend it here so every screen benefits.
2. **Use color by role, never by palette.** Write `text-danger-text`,
   `bg-warning/10`, `border-accent/30`. Do not write `red-500`, `amber-300`,
   `zinc-800`, `text-white`, `text-black` or hex values in new code. Role
   tokens flip with the theme; palette classes do not.
3. **Words with every color.** A status is a color plus a label or icon.
4. **Accent means "the main action" or "live/OK".** Not decoration. At most
   one `primary` button per view.

## Color roles

| Role | Use |
|---|---|
| `background`, `card`, `card-elevated` | Page, surface, surface on a surface |
| `border`, `border-subtle` | Outlines; dividers inside a card |
| `foreground`, `muted-foreground` | Primary text; secondary text and hints |
| `muted` | Quiet fills: hover, skeleton, inactive toggle |
| `accent` `success` `warning` `danger` `info` | Solid fills for that status |
| `on-<role>` | Text/icon on a solid fill (`bg-accent text-on-accent`) |
| `<role>-text` | Text/icon of that status on the page or a tint |
| `ring` | Keyboard focus outline (applied by `.ds-focus`) |

Tinted status recipe (what `Badge` does): `bg-<role>/10 border-<role>/30 text-<role>-text`.

`accent-foreground` predates this library and is near-white on a mid-green,
which is hard to read. Use `on-accent` for text on `bg-accent`.

## Type

Geist Sans for UI, Geist Mono for ids, timestamps and code (`font-mono`).
Dense console sizes have names: `text-nano` 9px (eyebrows), `text-micro` 10px
(badges), `text-caption` 11px (hints, meta). From 12px up use `text-xs`,
`text-sm`, `text-base`, `text-xl`. Don't add `text-[Npx]`.

## Spacing, radius, layers

- Spacing: Tailwind's default scale. Controls use `px-3` with heights
  `h-6 / h-8 / h-9` (xs / sm / md). Card padding `p-4`, gaps `gap-2`/`gap-3`.
- Radius: `rounded-md` controls, `rounded-xl` cards and dialogs, `rounded-full` badges.
- Layers: `z-(--z-sticky | --z-dropdown | --z-overlay | --z-modal | --z-toast | --z-tooltip)`.
  Never use numeric `z-[100]`.
- Shadows: `shadow-pop` (menus, tooltips), `shadow-modal`. Motion:
  `--duration-fast/base/slow` and `ease-out-expo`; always respect
  `prefers-reduced-motion` (the shipped animations already do).

## Components

| Component | Use it for | Notes |
|---|---|---|
| `Button` | Any action | `variant`: primary/secondary/outline/ghost/danger; `size` xs/sm/md; `loading`. Defaults `type="button"`. |
| `IconButton` | Icon-only action | `label` is required: it is the accessible name. |
| `Field` + `Input`/`Select`/`Textarea` | Form rows | `Field` wires label, hint and error via ids. Pass `invalid` through the render prop. |
| `Checkbox` / `Switch` | Boolean input | Switch applies immediately; Checkbox is submitted later. |
| `Badge` | Status/labels | `tone`, `dot`, `pulse`. |
| `Card`, `CardHeader`, `CardBody` | Grouped content | `elevated` when nested. |
| `Dialog` | Any modal | Escape, focus trap, scroll lock, focus restore. Mark the safe/first control with `data-autofocus`. |
| `Tabs` | Switching panels in place | Arrow/Home/End keys. Give the panel `role="tabpanel"`. |
| `Tooltip` | Short hints on icon controls | Never essential information. |
| `Spinner`, `Skeleton` | Loading | Prefer a skeleton shaped like the content. |

Already elsewhere, keep using them: `EmptyState` (`components/EmptyState.tsx`),
toasts and `useConfirm` (`lib/feedback.tsx`). Prefer `useConfirm` for simple
yes/no confirmations and `Dialog` for anything with content.

## Accessibility checklist

- Every control reachable and operable by keyboard; focus visible (`.ds-focus`).
- Icon-only controls have a label. Inputs have a `Field` label.
- Text meets 4.5:1 (3:1 for large text and UI boundaries) in both themes.
  `src/design/__tests__/tokens.test.ts` enforces this for the token pairs.

## Themes

Dark is the default and is defined in `globals.css` + `tokens.css`. Light is
defined in `tokens.css` under `.light`; put the class on `<html>` (or any
wrapper to preview a subtree). It is **not enabled app-wide yet**: older
screens use hard-coded `zinc-*`/`white`/`black` classes that don't respond to
tokens. Migrate a screen to role tokens and it works in light automatically.

## Reusing on another site (nurby.ai)

This folder is built to be lifted into the marketing site (Next.js +
Tailwind v4) without app code. `__tests__/portability.test.ts` enforces that
nothing here imports the app (`@/...`), Next.js, or anything but React.

1. **Copy** `src/design/` into the site (or sync it with a git subtree or a
   small script; a published package is the next step if drift becomes a
   problem). Do not edit the copy: change tokens here and re-sync.
2. **Styles**, in the site's global CSS after `@import "tailwindcss"`:
   ```css
   @import "../design/tokens.css";
   @import "../design/theme.css";
   ```
   No Tailwind? `tokens.css` alone gives every color as `hsl(var(--name))`.
3. **Fonts**: Geist Sans/Mono. The app self-hosts them; the site must provide
   `--font-sans` / `--font-mono` (the site's own Geist setup is fine).
4. **Page**: render the whole guide or pick sections.
   ```tsx
   import { Showcase } from "@/design/showcase/Showcase";
   <Showcase subtitle="The components and tokens the Nurby app is built from." />
   ```
   or import `ColorTokensSection`, `ButtonsSection`, `BadgesSection`,
   `FormControlsSection`, `CardTabsSection`, `DialogSection`,
   `TypeScaleSection` from `design/showcase/sections`.
5. **Data for custom visuals**: `colors`, `contrastPairs` and `contrastRatio`
   in `tokens.ts` are plain TypeScript, importable anywhere.

Both pages should show the same thing, so the public showcase should never
need its own copy of component or token code.

## Changing tokens

Edit `tokens.css` **and** `tokens.ts` together, then run
`npx vitest run src/design`. The tests fail if the two disagree or if any
pair drops below its contrast minimum.

## Known open questions

- The web dark background (`#131313`) and accent (`hsl(142 71% 45%)`) differ
  from the press kit (`#0A0A0A`, `#16B981`) and mobile (`#0A0A0A`, `#20C05C`).
  Phase 1 deliberately leaves the existing values untouched.
