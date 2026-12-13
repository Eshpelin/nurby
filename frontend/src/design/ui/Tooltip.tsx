import { useId } from "react";
import { cn } from "../cn";

/**
 * CSS-only tooltip for short, supplementary hints on a single focusable
 * child (an icon button, a truncated label). Shows on hover AND keyboard
 * focus. Never put essential information or interactive content in it.
 */
export function Tooltip({ text, side = "top", children }: {
  text: string;
  side?: "top" | "bottom";
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <span className="group/tip relative inline-flex">
      <span aria-describedby={id} className="inline-flex">{children}</span>
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-(--z-tooltip) -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-card-elevated px-2 py-1 text-caption text-foreground shadow-pop",
          "invisible opacity-0 transition-opacity duration-(--duration-fast) group-hover/tip:visible group-hover/tip:opacity-100 group-focus-within/tip:visible group-focus-within/tip:opacity-100",
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
        )}
      >
        {text}
      </span>
    </span>
  );
}
