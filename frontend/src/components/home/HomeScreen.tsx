"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/design";
import { useAuth } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { useWorkerHealth } from "@/lib/useWorkerHealth";
import { computeSystemStatus } from "@/lib/systemStatus";
import { AddCameraModal } from "@/components/AddCameraModal";
import { HouseholdModeControl } from "@/components/HouseholdModeControl";
import { LiveConversationCard } from "@/components/voice/LiveConversationCard";
import { LLMErrorToasts } from "@/components/LLMErrorToasts";
import { SystemStatusStrip } from "@/components/dashboard/SystemStatus";
import { LiveStage } from "./LiveStage";
import { RecentAlerts } from "./RecentAlerts";
import { NextStepCard } from "./NextStepCard";
import { MoreDialog } from "./MoreDialog";
import { pickNextStep } from "./nextStep";
import { useHomeData } from "./useHomeData";

/**
 * The home screen: one sentence of status, live video, the latest alerts and
 * at most one next step. Everything else is in the "More" dialog or on its
 * own page.
 */
export function HomeScreen({ onClassic }: { onClassic: () => void }) {
  const { user, authFetch } = useAuth();
  const router = useRouter();
  const t = (key: string, values?: Record<string, string | number>) => translate(user?.locale, key, values);
  const { cameras, camerasLoaded, alerts, hasRule, hasAiProvider, refreshCameras } = useHomeData();
  const { down: workersDown, degraded, hasRealCameras } = useWorkerHealth();
  const [addOpen, setAddOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const offline = cameras.filter((c) => c.status === "offline").length;
  const step = pickNextStep({
    isAdmin: user?.role === "admin",
    camerasLoaded,
    cameraCount: cameras.length,
    hasRule,
    hasAiProvider,
  });

  let headline = "";
  let tone: "ok" | "warn" | "idle" = "ok";
  if (camerasLoaded) {
    if (cameras.length === 0) { headline = t("home.status_none"); tone = "idle"; }
    else if (offline > 0) { headline = t("home.status_offline", { offline, count: cameras.length }); tone = "warn"; }
    else headline = t(cameras.length === 1 ? "home.status_one_ok" : "home.status_ok", { count: cameras.length });
  }

  const addDemo = async () => {
    try {
      const r = await authFetch("/api/cameras/demo", { method: "POST" });
      if (r.ok) void refreshCameras();
    } catch { /* the Add camera dialog is the fallback */ }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
      <LiveConversationCard cameraNames={Object.fromEntries(cameras.map((c) => [c.id, c.name]))} />

      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold" aria-live="polite">
          <span
            aria-hidden="true"
            className={`h-2.5 w-2.5 rounded-full ${tone === "ok" ? "bg-success" : tone === "warn" ? "bg-warning" : "bg-muted-foreground"}`}
          />
          {headline || <span className="text-muted-foreground">{t("home.loading")}</span>}
        </h1>
        <div className="flex items-center gap-2">
          <HouseholdModeControl inline />
          {cameras.length > 0 && user?.role === "admin" && (
            <Button variant="outline" onClick={() => setAddOpen(true)}>{t("home.add_camera")}</Button>
          )}
          <Button variant="ghost" onClick={() => setMoreOpen(true)}>{t("home.more")}</Button>
        </div>
      </header>

      <SystemStatusStrip
        status={computeSystemStatus({ workersDown, degraded, wsStatus: "connected", aiOffline: false, hasRealCameras })}
      />

      {step && (
        <NextStepCard step={step} t={t} onAddCamera={() => setAddOpen(true)} onDemo={addDemo} />
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {cameras.length > 0 ? (
          <LiveStage cameras={cameras} t={t} />
        ) : (
          <div className="flex min-h-48 items-center justify-center self-start rounded-xl border border-dashed border-border bg-card/30 p-6 text-center text-sm text-muted-foreground">
            {t("home.stage_empty")}
          </div>
        )}
        <RecentAlerts alerts={alerts} cameras={cameras} t={t} />
      </div>

      <MoreDialog
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        t={t}
        onClassic={() => { setMoreOpen(false); onClassic(); }}
      />
      {addOpen && (
        <AddCameraModal
          onClose={() => setAddOpen(false)}
          onSuccess={() => { setAddOpen(false); void refreshCameras(); router.refresh(); }}
        />
      )}
      <LLMErrorToasts />
    </div>
  );
}
