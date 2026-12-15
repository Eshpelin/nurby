"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { useWebSocket } from "@/lib/ws";
import { useToast, useConfirm } from "@/lib/feedback";
import {
  cameraLookup,
  personLookup,
  type Camera,
  type Person,
  type Rule,
  type TelegramChannelOption,
} from "@/components/rules/types";
import { RulesList } from "@/components/rules/RulesList";
import type { RuleHealth } from "@/components/rules/RuleCard";
import { RuleEventsPanel } from "@/components/rules/RuleEventsPanel";
import { TemplateGallery } from "@/components/rules/TemplateGallery";
import { WebhookSubscriptions } from "@/components/rules/WebhookSubscriptions";
import { RULE_PREFILL_KEY } from "@/lib/rule-prefill";
import { HouseholdModeControl } from "@/components/HouseholdModeControl";
import type { HouseholdMode } from "@/lib/household-mode";

const LAST_FIRED_CACHE_MS = 30_000;

export default function RulesPage() {
  const { authFetch, user } = useAuth();
  const t = (key: string, values?: Record<string, string | number>) => translate(user?.locale, key, values);
  const { subscribe } = useWebSocket();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [rules, setRules] = useState<Rule[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [persons, setPersons] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRule, setSelectedRule] = useState<Rule | null>(null);

  const [telegramChannels, setTelegramChannels] = useState<TelegramChannelOption[]>([]);
  const [telegramChannelsLoading, setTelegramChannelsLoading] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  // Current household mode (#184), so a mode-gated rule can say it is
  // paused rather than looking like it is broken.
  const [householdMode, setHouseholdMode] = useState<HouseholdMode | null>(null);

  // Most-recent event timestamp per rule. Computed from a single
  // /api/events fetch on mount + after each save. Cached for 30s.
  const [lastFiredByRule, setLastFiredByRule] = useState<Record<string, string | null>>({});
  const lastFiredFetchedAt = useRef<number>(0);
  const [healthByRule, setHealthByRule] = useState<Record<string, RuleHealth>>({});

  useEffect(() => {
    return subscribe("event_fired", (message) => {
      const ruleId = typeof message.rule_id === "string" ? message.rule_id : null;
      const timestamp = typeof message.timestamp === "string" ? message.timestamp : new Date().toISOString();
      if (!ruleId) return;
      setLastFiredByRule((current) => ({ ...current, [ruleId]: timestamp }));
    });
  }, [subscribe]);

  const fetchRules = useCallback(async () => {
    try {
      const res = await authFetch("/api/rules");
      if (res.ok) setRules(await res.json());
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const fetchCameras = useCallback(async () => {
    try {
      const res = await authFetch("/api/cameras");
      if (res.ok) {
        const list = await res.json();
        setCameras(list);
        cameraLookup.clear();
        for (const c of list) cameraLookup.set(c.id, c.name);
      }
    } catch {
      /* silent */
    }
  }, [authFetch]);

  const fetchPersons = useCallback(async () => {
    try {
      const res = await authFetch("/api/persons");
      if (res.ok) {
        const list = await res.json();
        setPersons(list);
        personLookup.clear();
        for (const p of list) personLookup.set(p.id, p.display_name);
      }
    } catch {
      /* silent */
    }
  }, [authFetch]);

  const fetchTelegramChannels = useCallback(async () => {
    setTelegramChannelsLoading(true);
    try {
      const res = await authFetch("/api/telegram/channels");
      if (res.ok) {
        const list: TelegramChannelOption[] = await res.json();
        setTelegramChannels(list);
      }
    } catch {
      /* silent */
    } finally {
      setTelegramChannelsLoading(false);
    }
  }, [authFetch]);

  // Per-rule "last fired" map straight from the backend (one GROUP BY),
  // replacing the old fetch-200-events-and-reduce-client-side workaround
  // that missed anything older than the window. Refreshed on save.
  const fetchLastFired = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastFiredFetchedAt.current < LAST_FIRED_CACHE_MS) return;
    try {
      const res = await authFetch("/api/rules/last-fired");
      if (!res.ok) return;
      // Stamp the cache only on success so a failed fetch retries on the
      // next call instead of pinning stale timestamps for the TTL.
      lastFiredFetchedAt.current = now;
      setLastFiredByRule(await res.json());
    } catch {
      /* silent */
    }
    try {
      const hr = await authFetch("/api/rules/health");
      if (hr.ok) setHealthByRule(await hr.json());
    } catch {
      /* silent. badges just don't render */
    }
  }, [authFetch]);

  useEffect(() => {
    (async () => {
      try {
        const r = await authFetch("/api/household/mode");
        if (r.ok) setHouseholdMode((await r.json()).mode);
      } catch {
        /* silent. Badges just fall back to showing the gate, not the pause. */
      }
    })();
  }, [authFetch]);

  useEffect(() => {
    fetchRules();
    fetchCameras();
    fetchPersons();
    fetchTelegramChannels();
    fetchLastFired(true);
  }, [fetchRules, fetchCameras, fetchPersons, fetchTelegramChannels, fetchLastFired]);

  const stashPrefillAndCreate = (synth: Rule) => {
    try {
      sessionStorage.setItem(RULE_PREFILL_KEY, JSON.stringify(synth));
    } catch {
      /* ignore quota errors. The create page just opens blank */
    }
    router.push("/rules/new");
  };

  const openCreate = () => router.push("/rules/new");

  const openEdit = (r: Rule) => router.push(`/rules/${r.id}/edit`);

  const openDuplicate = (r: Rule) => {
    // Clone, suffix name, force disabled so the copy doesn't fire
    // silently. Empty id means the create page POSTs a new rule.
    stashPrefillAndCreate({ ...r, id: "", name: `${r.name} (copy)`, enabled: false });
  };

  const openPersona = (synth: Rule) => stashPrefillAndCreate(synth);

  const handleDelete = async (id: string) => {
    const rule = rules.find((r) => r.id === id);
    const ok = await confirm({
      title: `Delete rule${rule ? ` "${rule.name}"` : ""}?`,
      body: "This stops all alerts for this condition. It cannot be undone.",
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await authFetch(`/api/rules/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 204) throw new Error();
      if (selectedRule?.id === id) setSelectedRule(null);
      fetchRules();
      toast.success("Rule deleted");
    } catch {
      toast.error("Could not delete the rule. Try again.");
    }
  };

  const handleToggle = async (rule: Rule) => {
    // Optimistic update so the card switches visually before the
    // round-trip lands.
    setRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, enabled: !rule.enabled } : r)),
    );
    try {
      await authFetch(`/api/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rule, enabled: !rule.enabled }),
      });
      fetchRules();
    } catch {
      /* silent. Revert handled on next fetchRules */
      fetchRules();
    }
  };

  const ruleCount = useMemo(() => rules.filter((rule) => !rule.is_system).length, [rules]);

  return (
    <div className="px-6 py-6">
      <div className="flex items-baseline justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("rules.title")}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t(ruleCount === 1 ? "rules.count_one" : "rules.count_other", { count: ruleCount })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-64 hidden md:block">
            <HouseholdModeControl compact />
          </div>
          {rules.some((r) => !r.is_system) && (
            <button
              onClick={() => setShowTemplates((v) => !v)}
              className="px-3 py-1.5 text-sm rounded-md border border-border hover:border-accent font-medium"
            >
              {t("rules.templates")}
            </button>
          )}
          <button
            onClick={openCreate}
            className="px-3 py-1.5 text-sm rounded-md bg-foreground text-background font-medium hover:opacity-90"
          >
            {t("rules.create")}
          </button>
        </div>
      </div>

      {showTemplates && rules.some((r) => !r.is_system) && (
        <div className="mb-6 rounded-lg border border-border bg-card/50 p-4">
          <TemplateGallery
            compact
            cameras={cameras}
            persons={persons}
            telegramChannels={telegramChannels}
            onUseTemplate={(synth) => {
              setShowTemplates(false);
              stashPrefillAndCreate(synth);
            }}
          />
        </div>
      )}

      {loading ? (
        <div className="text-sm text-muted-foreground py-20 text-center">
          Loading.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <RulesList
            rules={rules}
            cameras={cameras}
            persons={persons}
            selectedRuleId={selectedRule?.id ?? null}
            lastFiredByRule={lastFiredByRule}
            healthByRule={healthByRule}
            householdMode={householdMode}
            telegramChannels={telegramChannels}
            onSelect={setSelectedRule}
            onToggleEnabled={handleToggle}
            onEdit={openEdit}
            onDuplicate={openDuplicate}
            onDelete={handleDelete}
            onPrefillFromPersona={openPersona}
            onCreateBlank={openCreate}
          />
          {rules.some((r) => !r.is_system) && (
            <RuleEventsPanel selectedRule={selectedRule} cameras={cameras} />
          )}
        </div>
      )}

      <WebhookSubscriptions />
    </div>
  );
}
