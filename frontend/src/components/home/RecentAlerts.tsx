"use client";

import Link from "next/link";
import { Badge, Card, CardHeader, Skeleton, type Tone } from "@/design";
import { timeAgo } from "@/lib/time";
import type { Camera, Notification } from "@/app/dashboard-types";

type T = (key: string, values?: Record<string, string | number>) => string;

export function severityTone(severity: string): Tone {
  const s = severity.toLowerCase();
  if (s === "critical" || s === "high" || s === "alert") return "danger";
  if (s === "warning" || s === "medium") return "warning";
  return "info";
}

/** The latest few alerts. The full feed, search and filters live on /events. */
export function RecentAlerts({
  alerts,
  cameras,
  t,
}: {
  alerts: Notification[] | null;
  cameras: Camera[];
  t: T;
}) {
  const names = Object.fromEntries(cameras.map((c) => [c.id, c.name]));
  const unread = alerts?.filter((a) => !a.read).length ?? 0;

  return (
    <Card className="flex min-w-0 flex-col" aria-label={t("home.alerts")}>
      <CardHeader
        title={t("home.alerts")}
        actions={
          <>
            {unread > 0 && <Badge tone="accent">{t("home.alerts_unread", { count: unread })}</Badge>}
            <Link href="/events" className="ds-focus rounded text-xs text-accent-text hover:underline">
              {t("home.view_all")}
            </Link>
          </>
        }
      />
      {alerts === null ? (
        <div className="space-y-3 p-4" role="status" aria-label={t("home.loading")}>
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : alerts.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-sm font-medium">{t("home.no_alerts")}</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-muted-foreground">{t("home.no_alerts_body")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {alerts.map((a) => (
            <li key={a.id}>
              <Link
                href={a.camera_id ? `/cameras/${a.camera_id}` : "/events"}
                className="ds-focus flex items-start gap-3 px-4 py-3 hover:bg-muted/50"
              >
                <span
                  aria-hidden="true"
                  className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${a.read ? "bg-transparent" : "bg-accent"}`}
                />
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm leading-snug ${a.read ? "text-muted-foreground" : "text-foreground"}`}>
                    {a.message}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                    <Badge tone={severityTone(a.severity)}>{a.severity}</Badge>
                    {a.camera_id && names[a.camera_id] && <span className="truncate">{names[a.camera_id]}</span>}
                    <span className="font-mono">{timeAgo(a.created_at)}</span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
