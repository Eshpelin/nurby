import { cn } from "../cn";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

/** One recipe per status: 10% fill, 30% border, readable text token. */
const tones: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  accent: "bg-accent/10 text-accent-text border-accent/30",
  success: "bg-success/10 text-success-text border-success/30",
  warning: "bg-warning/10 text-warning-text border-warning/30",
  danger: "bg-danger/10 text-danger-text border-danger/30",
  info: "bg-info/10 text-info-text border-info/30",
};

const dots: Record<Tone, string> = {
  neutral: "bg-muted-foreground",
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/**
 * Small status label. Always pair color with words: color alone is not an
 * accessible signal. `dot` adds a leading status dot (`pulse` animates it).
 */
export function Badge({ tone = "neutral", dot, pulse, className, children }: {
  tone?: Tone;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-medium uppercase tracking-wider",
        tones[tone],
        className,
      )}
    >
      {dot && <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", dots[tone], pulse && "pulse-dot")} />}
      {children}
    </span>
  );
}
