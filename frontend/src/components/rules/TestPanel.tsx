"use client";

// TestPanel lets the user dry-run the current draft rule against
// /api/rules/test and replay an existing rule against the last N hours
// of persisted observations via /api/rules/{id}/replay.

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import type {
  Camera,
  RulePayload,
  RuleReplayResponse,
  RuleTestActionPreview,
  RuleTestAlertResponse,
  RuleTestResponse,
} from "./types";
import { timeAgo as timeAgoBase } from "@/lib/time";
import { translate } from "@/lib/i18n";

const REPLAY_HOURS_OPTIONS = [
  { value: 1, key: "rules.test.hours_1" },
  { value: 6, key: "rules.test.hours_6" },
  { value: 24, key: "rules.test.hours_24" },
  { value: 72, key: "rules.test.days_3" },
  { value: 168, key: "rules.test.days_7" },
];

// Trigger types whose match data is not persisted on the observation row.
// Surfaced as a yellow note when replay returns matched=0 but scanned>0.
const NON_REPLAYABLE_TRIGGERS = new Set([
  "audio_event",
  "clap_pattern",
  "speech_phrase",
]);

const timeAgo = (iso: string | null) => timeAgoBase(iso, { seconds: true });

function truncate(text: string | null, n: number): string {
  if (!text) return "";
  return text.length > n ? text.slice(0, n - 1) + "…" : text;
}

function cameraName(cameraId: string | null, cameras: Camera[]): string {
  if (!cameraId) return "Unknown camera";
  const cam = cameras.find((c) => c.id === cameraId);
  return cam ? cam.name : cameraId.slice(0, 8);
}

interface TestPanelProps {
  payload: () => RulePayload;
  existingRuleId: string | null;
  cameras: Camera[];
  className?: string;
}

export default function TestPanel({
  payload,
  existingRuleId,
  cameras,
  className,
}: TestPanelProps) {
  const { authFetch, token, user } = useAuth();
  const t = (key: string, values?: Record<string, string | number>) => translate(user?.locale, key, values);

  const [testing, setTesting] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [testResult, setTestResult] = useState<RuleTestResponse | null>(null);
  const [replayResult, setReplayResult] = useState<RuleReplayResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [alertResult, setAlertResult] = useState<RuleTestAlertResponse | null>(null);
  const [alertTesting, setAlertTesting] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replayHours, setReplayHours] = useState<number>(24);
  const [showObs, setShowObs] = useState(false);
  // Track the payload used for the current test result, so we can hint
  // the user when the form has changed since their last test.
  const [testedSnapshot, setTestedSnapshot] = useState<string | null>(null);
  const [currentSnapshot, setCurrentSnapshot] = useState<string | null>(null);

  // Cancel in-flight requests when the user re-clicks or the panel
  // unmounts. AbortController is preserved across renders via refs.
  const testAbortRef = useRef<AbortController | null>(null);
  const replayAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      testAbortRef.current?.abort();
      replayAbortRef.current?.abort();
    };
  }, []);

  // Cheap "form has changed since last test" indicator. We re-snapshot
  // the payload every time the user interacts. This is best-effort.
  useEffect(() => {
    const t = setInterval(() => {
      try {
        setCurrentSnapshot(JSON.stringify(payload()));
      } catch {
        // ignore
      }
    }, 500);
    return () => clearInterval(t);
  }, [payload]);

  const formChangedSinceTest =
    testedSnapshot !== null &&
    currentSnapshot !== null &&
    testedSnapshot !== currentSnapshot;

  const runTest = async () => {
    testAbortRef.current?.abort();
    const ctl = new AbortController();
    testAbortRef.current = ctl;

    const body = payload();
    const snapshot = JSON.stringify(body);
    setTesting(true);
    setTestError(null);
    try {
      const res = await authFetch("/api/rules/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: snapshot,
        signal: ctl.signal,
      });
      if (!res.ok) {
        if (res.status === 422) {
          const data = await res.json().catch(() => null);
          const detail = data?.detail;
          let first = t("rules.test.validation_failed");
          if (Array.isArray(detail) && detail.length > 0) {
            first = detail[0]?.msg || first;
          } else if (typeof detail === "string") {
            first = detail;
          }
          setTestError(`${first} ${t("rules.test.save_validation_failed")}`);
          setTestResult(null);
          return;
        }
        if (res.status >= 500) {
          setTestError(t("rules.test.unavailable"));
          setTestResult(null);
          return;
        }
        setTestError(t("rules.test.request_failed", { status: res.status }));
        setTestResult(null);
        return;
      }
      const data = (await res.json()) as RuleTestResponse;
      setTestResult(data);
      setTestedSnapshot(snapshot);
      setShowObs(false);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      setTestError(t("rules.test.network_error"));
      setTestResult(null);
    } finally {
      if (testAbortRef.current === ctl) {
        setTesting(false);
        testAbortRef.current = null;
      }
    }
  };

  const runReplay = async (hours: number) => {
    if (!existingRuleId) return;
    replayAbortRef.current?.abort();
    const ctl = new AbortController();
    replayAbortRef.current = ctl;
    // Client-side hard timeout. The backend can scan up to 10k rows.
    const timer = setTimeout(() => ctl.abort(), 30000);
    setReplaying(true);
    setReplayError(null);
    try {
      const res = await authFetch(
        `/api/rules/${existingRuleId}/replay?hours=${hours}`,
        { method: "POST", signal: ctl.signal },
      );
      if (!res.ok) {
        if (res.status >= 500) {
          setReplayError(t("rules.test.replay_unavailable"));
        } else {
          setReplayError(t("rules.test.request_failed", { status: res.status }));
        }
        setReplayResult(null);
        return;
      }
      const data = (await res.json()) as RuleReplayResponse;
      setReplayResult(data);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        setReplayError(t("rules.test.replay_timeout"));
      } else {
        setReplayError(t("rules.test.network_error"));
      }
      setReplayResult(null);
    } finally {
      clearTimeout(timer);
      if (replayAbortRef.current === ctl) {
        setReplaying(false);
        replayAbortRef.current = null;
      }
    }
  };

  const runAlertTest = async () => {
    if (!existingRuleId) return;
    setAlertTesting(true);
    setTestError(null);
    setAlertResult(null);
    try {
      const res = await authFetch(`/api/rules/${existingRuleId}/test-alert`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || t("rules.test.alert_failed", { status: res.status }));
      setAlertResult(data as RuleTestAlertResponse);
    } catch (e) {
      setTestError(e instanceof Error ? e.message : t("rules.test.alert_failed_generic"));
    } finally {
      setAlertTesting(false);
    }
  };

  // Trigger pattern type must be set for /test to be meaningful.
  let triggerTypeSet = false;
  try {
    const p = payload();
    triggerTypeSet = Boolean(p.trigger_pattern?.type);
  } catch {
    triggerTypeSet = false;
  }

  const matchedTrigger = testResult?.matched_trigger;
  const matchedTriggerType =
    typeof testResult?.synthesized_observation?.observation_type === "string"
      ? (testResult.synthesized_observation.observation_type as string)
      : "";
  // Used to decide whether to show the "non-replayable trigger" yellow note.
  const isNonReplayable = NON_REPLAYABLE_TRIGGERS.has(matchedTriggerType);

  return (
    <div className={`bg-card border border-border rounded-lg p-4 space-y-3 ${className || ""}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-sm font-semibold text-foreground">{t("rules.test.title")}</div>
          <div className="text-[11px] text-muted-foreground">
            {t("rules.test.description")}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runTest}
            disabled={!triggerTypeSet || testing}
            className="px-3 py-1.5 text-sm rounded-md bg-accent text-accent-foreground font-medium hover:opacity-90 disabled:opacity-50"
            title={triggerTypeSet ? t("rules.test.dry_run_title") : t("rules.test.pick_trigger")}
          >
            {testing ? t("rules.test.testing") : formChangedSinceTest && testResult ? t("rules.test.retest") : t("rules.test.test_rule")}
          </button>
          {existingRuleId && (
            <button
              type="button"
              onClick={runAlertTest}
              disabled={alertTesting}
              className="px-3 py-1.5 text-sm rounded-md border border-accent/50 text-accent hover:bg-accent/10 disabled:opacity-50"
              title={t("rules.test.send_alert_title")}
            >
              {alertTesting ? t("rules.test.sending") : t("rules.test.send_alert")}
            </button>
          )}
          <div className="flex items-center gap-1">
            <select
              value={replayHours}
              onChange={(e) => setReplayHours(parseInt(e.target.value, 10))}
              disabled={!existingRuleId || replaying}
              className="px-2 py-1.5 text-xs rounded-md bg-background border border-border focus:outline-none focus:border-accent disabled:opacity-50"
              title={t("rules.test.replay_window")}
            >
              {REPLAY_HOURS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{t(o.key)}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => runReplay(replayHours)}
              disabled={!existingRuleId || replaying}
              className="px-3 py-1.5 text-sm rounded-md border border-border hover:bg-muted disabled:opacity-50"
              title={existingRuleId ? t("rules.test.replay_title") : t("rules.test.save_first_replay")}
            >
              {replaying ? t("rules.test.replaying") : t("rules.test.replay")}
            </button>
          </div>
        </div>
      </div>

      {!triggerTypeSet && (
        <div className="text-[11px] text-muted-foreground">
          {t("rules.test.pick_trigger_enable")}
        </div>
      )}

      {testError && (
        <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2 whitespace-pre-wrap">
          {testError}
        </div>
      )}

      {alertResult && (
        <div className="rounded-md border border-accent/30 bg-accent/5 p-3 space-y-2">
          <div className="text-xs text-accent font-medium">{alertResult.message}</div>
          <div className="space-y-1">
            {alertResult.results.map((result) => (
              <div key={result.index} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{result.action_type}</span>
                <span className={
                  result.status === "success"
                    ? "text-emerald-400"
                    : result.status === "skipped" || result.status === "attempted"
                      ? "text-amber-400" : "text-red-400"
                }>
                  {result.status}{result.detail ? ` · ${result.detail}` : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {testResult && (
        <div className="rounded-md border border-border bg-background/50 p-3 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`px-2 py-0.5 text-xs font-semibold rounded ${
                testResult.matched
                  ? "bg-green-500/20 text-green-400 border border-green-500/40"
                  : "bg-red-500/20 text-red-400 border border-red-500/40"
              }`}
            >
              {testResult.matched ? t("rules.test.would_fire") : t("rules.test.would_not_fire")}
            </span>
            <span
              className={`px-1.5 py-0.5 text-[10px] rounded border ${
                matchedTrigger ? "border-green-500/40 text-green-400" : "border-zinc-500/40 text-zinc-400"
              }`}
            >
              {t("rules.test.trigger")} {matchedTrigger ? t("rules.test.ok") : t("rules.test.no")}
            </span>
            <span
              className={`px-1.5 py-0.5 text-[10px] rounded border ${
                testResult.matched_conditions ? "border-green-500/40 text-green-400" : "border-zinc-500/40 text-zinc-400"
              }`}
            >
              {t("rules.test.conditions")} {testResult.matched_conditions ? t("rules.test.ok") : t("rules.test.no")}
            </span>
            {testResult.schedule_blocked && (
              <span className="px-1.5 py-0.5 text-[10px] rounded border border-amber-500/40 text-amber-400">
                {t("rules.test.schedule_blocked")}
              </span>
            )}
            {formChangedSinceTest && (
              <span className="px-1.5 py-0.5 text-[10px] rounded border border-blue-500/40 text-blue-300 ml-auto">
                {t("rules.test.form_changed")}
              </span>
            )}
          </div>

          {/* Plain text, not monospace: this is the sentence a person reads to
              learn why their rule would or would not fire. */}
          <p className="text-sm text-foreground whitespace-pre-wrap">{testResult.reason}</p>
          <p className="text-xs text-muted-foreground">{t("rules.test.nothing_sent")}</p>

          {(testResult.warnings?.length ?? 0) > 0 && (
            <div className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-md px-2.5 py-1.5 space-y-0.5">
              {testResult.warnings!.map((w, i) => (
                <div key={i}>⚠ {w}</div>
              ))}
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={() => setShowObs((s) => !s)}
              className="text-[11px] text-blue-400 hover:underline"
            >
              {showObs ? t("rules.test.hide_event") : t("rules.test.show_event")}
            </button>
            {showObs && (
              <pre className="mt-2 text-[11px] font-mono bg-background border border-border rounded p-2 overflow-x-auto max-h-64">
                {JSON.stringify(testResult.synthesized_observation, null, 2)}
              </pre>
            )}
          </div>

          {testResult.would_fire.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {t("rules.test.would_have_fired", { count: testResult.would_fire.length })}
              </div>
              {testResult.would_fire.map((a) => (
                <ActionPreview key={a.index} action={a} t={t} />
              ))}
            </div>
          )}
          {testResult.matched && testResult.would_fire.length === 0 && (
            <div className="text-[11px] text-muted-foreground italic">
              {t("rules.test.matched_no_actions")}
            </div>
          )}
        </div>
      )}

      {replayError && (
        <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2 whitespace-pre-wrap">
          {replayError}
        </div>
      )}

      {replayResult && (
        <div className="rounded-md border border-border bg-background/50 p-3 space-y-3">
          <div className="text-sm">
            <span className="font-semibold">
              {t("rules.test.matched_of", { matched: replayResult.matched, scanned: replayResult.scanned })}
            </span>{" "}
            <span className="text-muted-foreground">
              {t("rules.test.over_last_hours", { hours: replayResult.hours })}
            </span>
          </div>

          {(replayResult.first_matched_at || replayResult.last_matched_at) && (
            <div className="text-[11px] text-muted-foreground">
              {t("rules.test.first_match")} {timeAgo(replayResult.first_matched_at)}
              {replayResult.last_matched_at && replayResult.last_matched_at !== replayResult.first_matched_at
                ? `, ${t("rules.test.last_match")} ${timeAgo(replayResult.last_matched_at)}`
                : ""}
              .
            </div>
          )}

          {replayResult.scanned === 0 && (
            <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded p-2">
              {t("rules.test.no_observations")}
            </div>
          )}

          {replayResult.scanned > 0 && replayResult.matched === 0 && (
            <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded p-2">
              {isNonReplayable
                ? t("rules.test.non_replayable")
                : t("rules.test.never_matched")}
            </div>
          )}

          {replayResult.samples.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {t("rules.test.sample_matches", { count: replayResult.samples.length })}
              </div>
              {replayResult.samples.map((s) => (
                <div key={s.observation_id} className="flex gap-3 items-start border border-border/60 rounded p-2 bg-background">
                  {s.thumbnail_path ? (
                    <img
                      src={`/api/observations/${s.observation_id}/thumbnail${token ? `?token=${token}` : ""}`}
                      alt=""
                      className="w-20 h-14 rounded object-cover bg-muted flex-shrink-0"
                    />
                  ) : (
                    <div className="w-20 h-14 rounded bg-muted flex-shrink-0 flex items-center justify-center text-[10px] text-muted-foreground">
                        {t("rules.test.no_thumbnail")}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs">
                      <span className="font-medium">{cameraName(s.camera_id, cameras)}</span>
                      <span className="text-muted-foreground"> · {timeAgo(s.timestamp)}</span>
                    </div>
                    {s.snippet && (
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {truncate(s.snippet, 140)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ActionPreview({
  action,
  t,
}: {
  action: RuleTestActionPreview;
  t: (key: string, values?: Record<string, string | number>) => string;
}) {
  const ra = action.rendered_action || {};
  const type = action.action_type;
  return (
    <div className="border border-border/60 rounded p-2 bg-background space-y-2">
      <div className="flex items-center gap-2">
        <span className="px-1.5 py-0.5 text-[10px] rounded bg-muted text-zinc-300">#{action.index}</span>
        <span className="px-1.5 py-0.5 text-[10px] rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
          {type}
        </span>
        {typeof ra.url === "string" && (
          <span className="text-[11px] font-mono text-zinc-400 truncate">{ra.url as string}</span>
        )}
      </div>

      {type === "telegram" && typeof ra.text === "string" && (
        <div className="rounded-lg bg-sky-500/10 border border-sky-500/30 p-2 text-xs text-zinc-200 whitespace-pre-wrap">
          {ra.text as string}
        </div>
      )}
      {type === "telegram" && typeof ra.template === "string" && typeof ra.text !== "string" && (
        <div className="rounded-lg bg-sky-500/10 border border-sky-500/30 p-2 text-xs text-zinc-200 whitespace-pre-wrap">
          {ra.template as string}
        </div>
      )}

      {(type === "webhook" || type === "api_call") && ra.payload_template !== undefined && (
        <div>
          <div className="text-[10px] uppercase text-muted-foreground mb-1">{t("rules.test.payload")}</div>
          <pre className="text-[11px] font-mono bg-background border border-border rounded p-2 overflow-x-auto max-h-48">
            {JSON.stringify(ra.payload_template, null, 2)}
          </pre>
        </div>
      )}

      <details>
        <summary className="text-[10px] text-muted-foreground cursor-pointer hover:text-foreground">
          {t("rules.test.rendered_action_json")}
        </summary>
        <pre className="mt-1 text-[11px] font-mono bg-background border border-border rounded p-2 overflow-x-auto max-h-48">
          {JSON.stringify(ra, null, 2)}
        </pre>
      </details>
    </div>
  );
}
