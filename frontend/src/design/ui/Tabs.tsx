"use client";

import { useRef } from "react";
import { cn } from "../cn";

export interface TabItem {
  id: string;
  label: string;
  /** Optional count or badge shown after the label. */
  trailing?: React.ReactNode;
}

/**
 * Controlled tab strip following the WAI-ARIA tabs pattern: Left/Right/Home/End
 * move and activate, only the active tab is in the tab order. Render the panel
 * yourself with `role="tabpanel"`, `id={`${id}-panel-${value}`}` and
 * `aria-labelledby={`${id}-tab-${value}`}`.
 */
export function Tabs({ id, items, value, onChange, label, className }: {
  /** Stable prefix used to link each tab to its panel. */
  id: string;
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  className?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function onKeyDown(e: React.KeyboardEvent, index: number) {
    const last = items.length - 1;
    const next =
      e.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : e.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    const target = items[next];
    onChange(target.id);
    refs.current[target.id]?.focus();
  }

  return (
    <div role="tablist" aria-label={label} className={cn("flex gap-1 border-b border-border", className)}>
      {items.map((item, i) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => { refs.current[item.id] = el; }}
            type="button"
            role="tab"
            id={`${id}-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`${id}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "ds-focus -mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-(--duration-fast)",
              selected
                ? "border-accent text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
            {item.trailing}
          </button>
        );
      })}
    </div>
  );
}
