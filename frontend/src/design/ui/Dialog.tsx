"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "../cn";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  /** Buttons, right-aligned under the body. */
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg";
  /** Set false for flows where clicking outside must not discard work. */
  closeOnBackdrop?: boolean;
  /** Portal target. Defaults to document.body; pass a themed wrapper to scope `.light`. */
  container?: HTMLElement | null;
  children?: React.ReactNode;
}

const widths = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl" };

/**
 * The one modal. Replaces the hand-rolled `fixed inset-0` overlays.
 * Provides role="dialog", aria-modal, a labelled title, Escape to close,
 * a Tab focus trap, body scroll lock and focus restoration on close.
 */
export function Dialog({ open, onClose, title, description, footer, size = "md", closeOnBackdrop = true, container, children }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const el = panel.current;
    // Focus the first control, else the panel itself, so Escape and Tab work immediately.
    (el?.querySelector<HTMLElement>("[data-autofocus]") ?? el?.querySelector<HTMLElement>(FOCUSABLE) ?? el)?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-(--z-modal) flex items-center justify-center bg-overlay/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          "ds-dialog flex max-h-[calc(100vh-2rem)] w-full flex-col rounded-xl border border-border bg-card-elevated shadow-modal outline-none",
          widths[size],
        )}
      >
        <div className="border-b border-border-subtle px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-foreground">{title}</h2>
          {description && <p id={descId} className="mt-1 text-xs text-muted-foreground">{description}</p>}
        </div>
        {children && <div className="overflow-y-auto px-5 py-4 text-sm text-foreground">{children}</div>}
        {footer && <div className="flex justify-end gap-2 border-t border-border-subtle px-5 py-3">{footer}</div>}
      </div>
    </div>,
    container ?? document.body,
  );
}
