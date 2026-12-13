"use client";

import { useState } from "react";
import { Tabs, cn } from "../index";
import type { ThemeName } from "../tokens";
import {
  BadgesSection, ButtonsSection, CardTabsSection, ColorTokensSection,
  DialogSection, FormControlsSection, TypeScaleSection,
} from "./sections";

/**
 * The full style guide as one page body, with its own dark/light switch.
 * Depends only on the design library, so it can be rendered as-is by the
 * app's /design route or by a marketing site's page.
 */
export function Showcase({ subtitle, className }: { subtitle?: React.ReactNode; className?: string }) {
  const [theme, setTheme] = useState<ThemeName>("dark");
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);

  return (
    <div
      ref={setWrapper}
      className={cn(theme === "light" && "light", "min-h-screen bg-background text-foreground", className)}
    >
      <main className="mx-auto max-w-5xl space-y-10 px-6 py-8">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">Nurby design library</h1>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <Tabs
            id="theme"
            label="Theme"
            value={theme}
            onChange={(v) => setTheme(v as ThemeName)}
            items={[{ id: "dark", label: "Dark" }, { id: "light", label: "Light" }]}
          />
        </header>
        <ColorTokensSection theme={theme} />
        <TypeScaleSection />
        <ButtonsSection />
        <BadgesSection />
        <FormControlsSection />
        <CardTabsSection />
        <DialogSection container={wrapper} />
      </main>
    </div>
  );
}
