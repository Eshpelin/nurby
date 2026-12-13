"use client";

import Link from "next/link";
import { Dialog } from "@/design";

type T = (key: string, values?: Record<string, string | number>) => string;

/** Everything that used to crowd the first screen, one click away. */
export function MoreDialog({
  open,
  onClose,
  t,
  onClassic,
}: {
  open: boolean;
  onClose: () => void;
  t: T;
  onClassic: () => void;
}) {
  const links = [
    { href: "/search", label: t("home.more_ask") },
    { href: "/timeline", label: t("home.more_timeline") },
    { href: "/people", label: t("home.more_people") },
    { href: "/rules", label: t("home.more_rules") },
  ];
  return (
    <Dialog open={open} onClose={onClose} title={t("home.more_title")} size="sm">
      <ul className="-mx-2 flex flex-col">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} onClick={onClose} className="ds-focus block rounded-md px-2 py-2.5 text-sm hover:bg-muted">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onClassic}
        className="ds-focus mt-3 rounded text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {t("home.more_classic")}
      </button>
    </Dialog>
  );
}
