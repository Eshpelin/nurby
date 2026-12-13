"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { PROVIDERS_CHANGED_EVENT } from "@/lib/providers-changed";
import type { Camera, Notification } from "@/app/dashboard-types";

/** The small slice of data the home screen needs. Everything else lives on
 * its own page, so this stays cheap to poll. */
export function useHomeData() {
  const { authFetch } = useAuth();
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [camerasLoaded, setCamerasLoaded] = useState(false);
  const [alerts, setAlerts] = useState<Notification[] | null>(null);
  const [hasRule, setHasRule] = useState<boolean | null>(null);
  const [hasAiProvider, setHasAiProvider] = useState<boolean | null>(null);

  const fetchCameras = useCallback(async () => {
    try {
      const res = await authFetch("/api/cameras");
      if (res.ok) setCameras(await res.json());
    } catch { /* keep the last list */ }
    finally { setCamerasLoaded(true); }
  }, [authFetch]);

  const fetchAlerts = useCallback(async () => {
    try {
      const res = await authFetch("/api/notifications?limit=8");
      if (res.ok) setAlerts(await res.json());
      else setAlerts((prev) => prev ?? []);
    } catch { setAlerts((prev) => prev ?? []); }
  }, [authFetch]);

  useEffect(() => {
    void fetchCameras();
    const i = setInterval(fetchCameras, 10000);
    return () => clearInterval(i);
  }, [fetchCameras]);

  useEffect(() => {
    void fetchAlerts();
    const i = setInterval(fetchAlerts, 20000);
    return () => clearInterval(i);
  }, [fetchAlerts]);

  useEffect(() => {
    authFetch("/api/rules")
      .then((r) => (r.ok ? r.json() : null))
      .then((rules: unknown[] | null) => setHasRule(Array.isArray(rules) ? rules.length > 0 : null))
      .catch(() => setHasRule(null));
  }, [authFetch]);

  useEffect(() => {
    const load = () =>
      authFetch("/api/providers")
        .then((r) => (r.ok ? r.json() : null))
        .then((p: { active: boolean }[] | null) => setHasAiProvider(Array.isArray(p) ? p.some((x) => x.active) : null))
        .catch(() => setHasAiProvider(null));
    void load();
    window.addEventListener(PROVIDERS_CHANGED_EVENT, load);
    return () => window.removeEventListener(PROVIDERS_CHANGED_EVENT, load);
  }, [authFetch]);

  return { cameras, camerasLoaded, alerts, hasRule, hasAiProvider, refreshCameras: fetchCameras };
}
