import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../cn";

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  label: string;
  description?: string;
}

/** Native checkbox, styled. Keyboard and form behavior come from the browser. */
export const Checkbox = forwardRef<HTMLInputElement, Props>(function Checkbox(
  { label, description, className, ...rest },
  ref,
) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50", className)}>
      <input ref={ref} type="checkbox" className="ds-focus mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--accent))]" {...rest} />
      <span className="flex flex-col">
        <span className="text-sm text-foreground">{label}</span>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
});

/** On/off setting that applies immediately. Use Checkbox for form fields submitted later. */
export const Switch = forwardRef<HTMLInputElement, Props>(function Switch(
  { label, description, className, ...rest },
  ref,
) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-3 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50", className)}>
      <span className="flex flex-col">
        <span className="text-sm text-foreground">{label}</span>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </span>
      <span className="relative mt-0.5 shrink-0">
        <input ref={ref} type="checkbox" role="switch" className="peer sr-only" {...rest} />
        <span className="block h-5 w-9 rounded-full bg-muted transition-colors duration-(--duration-fast) peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-foreground transition-transform duration-(--duration-fast) peer-checked:translate-x-4 peer-checked:bg-on-accent" />
      </span>
    </label>
  );
});
