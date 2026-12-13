"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge, cn } from "@/design";
import { CameraPlayer } from "@/components/CameraPlayer";
import type { Camera } from "@/app/dashboard-types";

type T = (key: string, values?: Record<string, string | number>) => string;

const statusTone = { live: "success", recording: "danger", offline: "neutral" } as const;
const statusWord = { live: "Live", recording: "Rec", offline: "Offline" } as const;

/** One large live feed, with the other cameras as quiet text chips.
 * Only the featured camera streams, so the first screen stays light. */
export function LiveStage({ cameras, t }: { cameras: Camera[]; t: T }) {
  const [featuredId, setFeaturedId] = useState<string | null>(null);
  const featured = cameras.find((c) => c.id === featuredId) ?? cameras[0];

  // `featured` already falls back to the first camera if the chosen one is removed.
  if (!featured) return null;

  return (
    <section aria-label={t("home.live")} className="flex min-w-0 flex-col gap-2">
      <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-black">
        <CameraPlayer key={featured.id} camera={featured} objectFit="contain" />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/60 to-transparent p-3">
          <span className="truncate text-sm font-medium text-white">{featured.name}</span>
          <Badge tone={statusTone[featured.status]} dot pulse={featured.status !== "offline"}>
            {statusWord[featured.status]}
          </Badge>
        </div>
        <Link
          href={`/cameras/${featured.id}`}
          className="ds-focus absolute bottom-3 right-3 rounded-md bg-black/60 px-2.5 py-1 text-xs text-white hover:bg-black/80"
        >
          {featured.name} →
        </Link>
      </div>

      {cameras.length > 1 && (
        <div role="tablist" aria-label="Cameras" className="flex flex-wrap gap-1.5">
          {cameras.map((c) => {
            const selected = c.id === featured.id;
            return (
              <button
                key={c.id}
                role="tab"
                aria-selected={selected}
                onClick={() => setFeaturedId(c.id)}
                className={cn(
                  "ds-focus flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                  selected
                    ? "border-accent/40 bg-accent/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <span
                  className={cn("h-1.5 w-1.5 rounded-full", c.status === "offline" ? "bg-muted-foreground" : c.status === "recording" ? "bg-danger" : "bg-success")}
                  aria-hidden="true"
                />
                {c.name}
                {c.status === "offline" && <span className="text-caption text-muted-foreground">· offline</span>}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
