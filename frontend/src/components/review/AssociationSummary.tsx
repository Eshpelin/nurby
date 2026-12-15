"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { formatDateTime, getDisplayLocale } from "@/lib/time";
import { translate, type Locale } from "@/lib/i18n";
import { SafeImage } from "@/components/SafeImage";

type Association = {
  id: string;
  subject_kind: string;
  subject_key: string;
  object_kind: string;
  object_key: string;
  object_label: string | null;
  relation: string;
  status: string;
  user_confirmed: boolean;
  evidence_count: number;
  supporting_evidence_count?: number;
  contradictory_evidence_count?: number;
  confidence_score?: number | null;
  decision_explanation?: string | null;
  distinct_days: number;
  counterpart_label: string;
  evidence_url: string;
};

type EvidenceDetail = {
  privacy?: {
    sensitive_evidence_restricted: boolean;
    camera_policies: {
      camera_id: string;
      camera_name: string;
      recording: { retention_days: number };
      audio: {
        raw_audio_stored: boolean;
        raw_audio_retention_days: number;
        transcript_store: string;
        transcript_retention_days: number;
      };
    }[];
  };
  evidence: {
    id: string;
    observed_at: string;
    role: string;
    score: number | null;
    explanation: string | null;
    observation_ids: string[];
    metadata: Record<string, unknown>;
    source_url: string | null;
    source_status: "available" | "source_changed" | "source_expired";
  }[];
};

type AssociationSummaryProps = {
  objectKind?: string;
  objectKey?: string;
  subjectKind?: string;
  subjectKey?: string;
};

export function AssociationSummary({ objectKind, objectKey, subjectKind, subjectKey }: AssociationSummaryProps) {
  const { authFetch, token, user } = useAuth();
  const locale = (user?.locale || getDisplayLocale() || "en") as Locale;
  const t = (key: string, values?: Record<string, string | number>) => translate(locale, key, values);
  const [items, setItems] = useState<Association[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, EvidenceDetail>>({});

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (objectKind) params.set("object_kind", objectKind);
    if (objectKey) params.set("object_key", objectKey);
    if (subjectKind) params.set("subject_kind", subjectKind);
    if (subjectKey) params.set("subject_key", subjectKey);
    const response = await authFetch(`/api/review/associations?${params.toString()}`);
    if (response.ok) setItems(await response.json());
    else setItems([]);
  }, [authFetch, objectKey, objectKind, subjectKey, subjectKind]);

  useEffect(() => { void load(); }, [load]);

  const toggleEvidence = async (item: Association) => {
    if (expanded === item.id) {
      setExpanded(null);
      return;
    }
    setExpanded(item.id);
    if (details[item.id]) return;
    const response = await authFetch(item.evidence_url);
    if (response.ok) {
      const detail: EvidenceDetail = await response.json();
      setDetails((current) => ({ ...current, [item.id]: detail }));
    }
  };

  const changeDecision = async (item: Association, decision: "revoke" | "restore") => {
    const response = await authFetch(`/api/review/relationship-suggestions/${item.id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (response.ok) void load();
  };

  if (items === null || items.length === 0) return null;

  const relationLabel = (relation: string) => t(`association.relation_${relation}`);
  const statusLabel = (item: Association) => item.user_confirmed
    ? t("association.confirmed")
    : item.status === "candidate"
      ? t("association.suggested")
      : t(`association.status_${item.status}`);

  return (
    <section className="mb-4 rounded-md border border-border bg-card/40 p-3" aria-label={t("association.title")}>
      <div className="mb-2 text-[10px] uppercase tracking-wide text-muted-foreground">{t("association.title")}</div>
      <div className="space-y-1.5">
        {items.map((item) => {
          const label = item.counterpart_label;
          const relation = item.relation === "accompanies" ? t("association.relation_often_with") : relationLabel(item.relation);
          return (
            <div key={item.id} className="rounded border border-border/70 px-2.5 py-2">
              <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs">
                  {relation} <span className="font-medium">{label}</span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {t(item.distinct_days === 1 ? "association.visits_one" : "association.visits_other", { count: item.distinct_days })} · {t(item.evidence_count === 1 ? "association.episodes_one" : "association.episodes_other", { count: item.evidence_count })}
                  {(item.supporting_evidence_count ?? 0) > 0 && ` · ${t("association.support", { count: item.supporting_evidence_count ?? 0 })}`}
                  {(item.contradictory_evidence_count ?? 0) > 0 && ` · ${t("association.conflict", { count: item.contradictory_evidence_count ?? 0 })}`}
                </div>
                {item.decision_explanation && (
                  <div className="mt-1 text-[10px] text-muted-foreground">{item.decision_explanation}</div>
                )}
              </div>
              <span className={`text-[10px] ${item.status === "established" ? "text-emerald-400" : "text-amber-300"}`}>
                {statusLabel(item)}
              </span>
              {!item.user_confirmed && item.status !== "archived" && (
                <Link href="/events" className="text-[10px] text-accent hover:underline">{t("association.review")}</Link>
              )}
              {item.user_confirmed && item.status === "established" && (
                <button type="button" onClick={() => void changeDecision(item, "revoke")} className="text-[10px] text-muted-foreground hover:text-foreground">
                  {t("association.remove")}
                </button>
              )}
              {item.status === "archived" && (
                <button type="button" onClick={() => void changeDecision(item, "restore")} className="text-[10px] text-accent hover:underline">
                  {t("association.restore")}
                </button>
              )}
              <button type="button" onClick={() => void toggleEvidence(item)} className="text-[10px] text-muted-foreground hover:text-foreground">
                {expanded === item.id ? t("association.hide_evidence") : t("association.evidence")}
              </button>
              </div>
              {expanded === item.id && details[item.id] && (
                <div className="mt-2 space-y-1 border-t border-border/60 pt-2">
                  {details[item.id].privacy && (
                    <div className="mb-2 rounded border border-border/60 bg-background/40 px-2 py-1.5 text-[10px] text-muted-foreground">
                      <div className="mb-1 uppercase tracking-wide">{t("review.privacy_summary")}</div>
                      {details[item.id].privacy!.sensitive_evidence_restricted && (
                        <p className="mb-1 text-amber-200">{t("review.sensitive_evidence_restricted")}</p>
                      )}
                      {details[item.id].privacy!.camera_policies.map((policy) => (
                        <div key={policy.camera_id} className="space-y-0.5">
                          <div className="text-foreground">{policy.camera_name}</div>
                          <div>{t("review.recording_retention", { days: policy.recording.retention_days })}</div>
                          <div>{t("review.audio_retention", { days: policy.audio.raw_audio_retention_days, stored: policy.audio.raw_audio_stored ? t("review.stored") : t("review.not_stored") })}</div>
                          <div>{t("review.transcript_retention", { days: policy.audio.transcript_retention_days, mode: policy.audio.transcript_store })}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {details[item.id].evidence.slice(0, 5).map((evidence) => (
                    <div key={evidence.id} className="text-[10px] text-muted-foreground">
                      <span className={evidence.role === "contradictory" ? "text-amber-300" : "text-emerald-300"}>
                        {evidence.role === "contradictory" ? t("association.conflict_label") : t("association.support_label")}
                      </span>
                      {` · ${formatDateTime(evidence.observed_at)}`}
                      {typeof evidence.score === "number" && (
                        <span className="ml-2 text-foreground/80" title={t("association.source_score")}>
                          {t("association.source_score_value", { score: Math.round(evidence.score * 100) })}
                        </span>
                      )}
                      {evidence.explanation ? ` — ${evidence.explanation}` : ""}
                      {Array.isArray(evidence.metadata.plate_reads) && evidence.metadata.plate_reads.length > 0 && (
                        <span className="ml-2 text-foreground/80">
                          {t("association.plate_reads", { reads: (evidence.metadata.plate_reads as { text?: string; confidence?: number | null }[])
                            .map((read) => `${read.text || "unknown"}${typeof read.confidence === "number" ? ` (${Math.round(read.confidence * 100)}%)` : ""}`)
                            .join(", ") })}
                        </span>
                      )}
                      {token && evidence.observation_ids.length > 0 && (
                        <div className="mt-1 flex gap-1.5" aria-label={t("association.evidence_thumbnails")}>
                          {evidence.observation_ids.slice(0, 3).map((observationId) => {
                            const thumbnail = `/api/observations/${observationId}/thumbnail?token=${encodeURIComponent(token)}`;
                            return (
                              <a key={observationId} href={thumbnail} target="_blank" rel="noreferrer" title={t("association.open_evidence_frame")}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <SafeImage src={thumbnail} alt={t("association.open_evidence_frame")} className="h-12 w-16 rounded border border-border object-cover" />
                              </a>
                            );
                          })}
                        </div>
                      )}
                      {typeof evidence.metadata.visit_timing === "object" && evidence.metadata.visit_timing !== null &&
                        typeof (evidence.metadata.visit_timing as { relation_hint?: unknown }).relation_hint === "string" && (
                          <span className="ml-2 text-foreground/80">
                            {t("association.observed_timing", { timing: relationLabel((evidence.metadata.visit_timing as { relation_hint: string }).relation_hint) })}
                          </span>
                        )}
                      {evidence.source_url && (
                        <a href={evidence.source_url} target="_blank" rel="noreferrer" className="ml-2 text-accent hover:underline">
                          {evidence.metadata.transcript_id ? t("association.open_transcript") : evidence.metadata.transcript_id === undefined && evidence.source_url.includes("journeys") ? t("association.open_journey") : t("association.open_source")}
                        </a>
                      )}
                      {evidence.source_status === "source_changed" && <span className="ml-2 italic">{t("association.source_changed")}</span>}
                      {evidence.source_status === "source_expired" && <span className="ml-2 italic">{t("association.source_expired")}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
