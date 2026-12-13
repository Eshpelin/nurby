import { cn } from "../cn";

/** Indeterminate progress. Announces itself to screen readers via `label`. */
export function Spinner({ size = "md", label, className }: {
  size?: "sm" | "md" | "lg";
  label?: string;
  className?: string;
}) {
  const px = { sm: "h-3.5 w-3.5", md: "h-5 w-5", lg: "h-8 w-8" }[size];
  return (
    <span role={label ? "status" : undefined} aria-label={label} className="inline-flex">
      <svg
        className={cn("ds-spin", px, className)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" opacity="0.25" />
        <path d="M21 12a9 9 0 0 0-9-9" />
      </svg>
    </span>
  );
}

/** Placeholder block for content that is loading. Size it with className. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("ds-skeleton rounded-md bg-muted", className)} />;
}
