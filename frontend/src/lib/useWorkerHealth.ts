"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";

/** Fired when cameras are added so health-derived UI (the top-bar status pill)
 * updates now instead of on the next 20s poll. */
export const CAMERAS_CHANGED_EVENT = "nurby:cameras-changed";

export function notifyCamerasChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CAMERAS_CHANGED_EVENT));
}

interface Workers {
  ingestion: boolean;
  perception: boolean;
}

const LABELS: Record<keyof Workers, string> = {
  ingestion: "video ingestion",
  perception: "AI perception",
};

export interface DegradedComponent {
  id: string;
  label: string;
  detail: string;
}

/**
 * Which background workers are down, and which pipeline components are alive
 * but functionally broken (degraded).
 *
 * Exists because a stopped worker used to be invisible: the dashboard said
 * "Nothing happened yet" and the doctor blamed the user's stream URL and
 * credentials, while the real answer was that nothing was running. The same
 * blind spot applied one level deeper: a worker could heartbeat while its
 * pipeline silently produced nothing (a model that failed to load, a write
 * path that crashed on every row). `degraded` surfaces those.
 *
 * Returns [] while loading or unknown, so callers never flash a false
 * "not running" during the first poll.
 */
export function useWorkerHealth(): {
  down: string[];
  degraded: DegradedComponent[];
  loaded: boolean;
  /** Whether any non-demo camera exists. Defaults to true while unknown
   * so a slow poll never mutes a real outage — it only ever *calms* the
   * banner once the server confirms there is nothing to capture (#318). */
  hasRealCameras: boolean;
  /** Enabled cameras the ingestion worker cannot open. Only names seen
   * offline on two consecutive polls are reported, so a camera that is
   * still connecting right after being added does not flash an alert. */
  camerasOffline: string[];
  /** How many enabled cameras exist (to tell "one is down" from "all are"). */
  camerasEnabled: number;
} {
  const { authFetch, token } = useAuth();
  const [workers, setWorkers] = useState<Workers | null>(null);
  const [degraded, setDegraded] = useState<DegradedComponent[]>([]);
  const [hasRealCameras, setHasRealCameras] = useState(true);
  const [camerasOffline, setCamerasOffline] = useState<string[]>([]);
  const [camerasEnabled, setCamerasEnabled] = useState(0);
  const prevOffline = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await authFetch("/api/system/health");
      if (res.ok) {
        const data = await res.json();
        setWorkers(data?.workers ?? null);
        setDegraded(Array.isArray(data?.degraded) ? data.degraded : []);
        if (typeof data?.has_real_cameras === "boolean") {
          setHasRealCameras(data.has_real_cameras);
        }
        const offlineNow: string[] = Array.isArray(data?.cameras_offline)
          ? data.cameras_offline.map((c: { name: string }) => c.name)
          : [];
        setCamerasOffline(offlineNow.filter((n) => prevOffline.current.has(n)));
        prevOffline.current = new Set(offlineNow);
        setCamerasEnabled(typeof data?.cameras_enabled === "number" ? data.cameras_enabled : 0);
      }
    } catch {
      /* leave the last known value; a transient poll failure is not a
         reason to claim the workers are down */
    }
  }, [authFetch]);

  useEffect(() => {
    if (!token) return;
    load();
    const id = setInterval(load, 20000);
    window.addEventListener(CAMERAS_CHANGED_EVENT, load);
    return () => {
      clearInterval(id);
      window.removeEventListener(CAMERAS_CHANGED_EVENT, load);
    };
  }, [token, load]);

  const down = useMemo(() => {
    if (!workers) return [];
    return (Object.keys(LABELS) as (keyof Workers)[])
      .filter((k) => workers[k] === false)
      .map((k) => LABELS[k]);
  }, [workers]);

  return { down, degraded, loaded: workers !== null, hasRealCameras, camerasOffline, camerasEnabled };
}
