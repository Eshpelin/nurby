import type { HTMLAttributes } from "react";
import { cn } from "../cn";

/** Surface for a group of related content. `elevated` is for cards that sit on another card. */
export function Card({ elevated, className, ...rest }: HTMLAttributes<HTMLDivElement> & { elevated?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border",
        elevated ? "bg-card-elevated" : "bg-card",
        className,
      )}
      {...rest}
    />
  );
}

export function CardHeader({ title, description, actions }: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-3">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...rest} />;
}
