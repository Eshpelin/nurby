"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { extractApiError } from "@/lib/api-error";
import { translate, type Locale } from "@/lib/i18n";

interface ImportCamera {
  key: string;
  name: string;
  ok: boolean;
  problem: string | null;
  missing_secrets: string[];
  notes: string[];
  not_imported: string[];
  already_exists: boolean;
  created: boolean;
  payload: { stream_url?: string; stream_type?: string } | null;
}

interface ImportResult {
  cameras: ImportCamera[];
  missing_secrets: string[];
  global_notes: string[];
  created?: number;
}

function hostOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** "Switch from Frigate": paste config.yml, review what comes across, import. */
export default function FrigateImportPanel({ onImported }: { onImported: () => void }) {
  const { authFetch, user } = useAuth();
  const locale = (user?.locale as Locale) || "en";
  const t = (key: string, values?: Record<string, string | number>) => translate(locale, key, values);

  const [config, setConfig] = useState("");
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(apply: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch("/api/cameras/import/frigate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config,
          secrets,
          apply,
          only: apply ? Array.from(picked) : undefined,
        }),
      });
      if (!res.ok) {
        setError(await extractApiError(res, t("frigate_import.failed")));
        return;
      }
      const data: ImportResult = await res.json();
      setResult(data);
      if (apply) {
        if ((data.created ?? 0) > 0) onImported();
      } else {
        setPicked(
          new Set(
            data.cameras
              .filter((c) => c.ok && c.missing_secrets.length === 0 && !c.already_exists)
              .map((c) => c.key),
          ),
        );
      }
    } catch {
      setError(t("frigate_import.failed"));
    } finally {
      setBusy(false);
    }
  }

  function toggle(key: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const inputClass =
    "w-full rounded-md border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary";

  if (result?.created !== undefined) {
    const skipped = result.cameras.filter((c) => !c.created);
    return (
      <div className="space-y-3" data-testid="frigate-import-done">
        <p className="text-sm font-medium">{t("frigate_import.done", { count: result.created })}</p>
        {skipped.length > 0 && (
          <ul className="text-xs text-muted-foreground space-y-1">
            {skipped.map((c) => (
              <li key={c.key}>
                {c.name}: {c.already_exists ? t("frigate_import.exists") : c.problem || (c.missing_secrets.length ? t("frigate_import.needs_secret") : t("frigate_import.not_selected"))}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("frigate_import.intro")}</p>
      {!result && (
        <>
          <textarea
            value={config}
            onChange={(e) => setConfig(e.target.value)}
            rows={9}
            spellCheck={false}
            placeholder={"cameras:\n  front_door:\n    ffmpeg:\n      inputs:\n        - path: rtsp://..."}
            aria-label={t("frigate_import.label")}
            className={`${inputClass} font-mono text-xs`}
          />
          <p className="text-xs text-muted-foreground">{t("frigate_import.privacy")}</p>
        </>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {result && (
        <div className="space-y-3">
          {result.missing_secrets.length > 0 && (
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="text-xs text-muted-foreground">{t("frigate_import.secrets_help")}</p>
              {result.missing_secrets.map((name) => (
                <label key={name} className="block text-xs">
                  <span className="font-mono">{name}</span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={secrets[name] ?? ""}
                    onChange={(e) => setSecrets({ ...secrets, [name]: e.target.value })}
                    className={`${inputClass} mt-1`}
                  />
                </label>
              ))}
              <button type="button" disabled={busy} onClick={() => run(false)} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-muted transition-colors">
                {t("frigate_import.apply_values")}
              </button>
            </div>
          )}
          <ul className="space-y-2">
            {result.cameras.map((c) => {
              const ready = c.ok && c.missing_secrets.length === 0 && !c.already_exists;
              return (
                <li key={c.key} className="rounded-md border border-border p-3">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" disabled={!ready} checked={picked.has(c.key)} onChange={() => toggle(c.key)} className="mt-1" />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">{c.name}</span>
                        <span className="text-xs text-muted-foreground truncate">{hostOf(c.payload?.stream_url)}</span>
                      </span>
                      <span className="block text-xs mt-0.5">
                        {c.already_exists
                          ? <span className="text-muted-foreground">{t("frigate_import.exists")}</span>
                          : !c.ok
                            ? <span className="text-destructive">{c.problem}</span>
                            : c.missing_secrets.length > 0
                              ? <span className="text-amber-500">{t("frigate_import.needs_secret")}</span>
                              : <span className="text-primary">{t("frigate_import.ready")}</span>}
                      </span>
                      {[...c.notes, ...c.not_imported.map((n) => `${t("frigate_import.not_copied")}: ${n}`)].map((n, i) => (
                        <span key={i} className="block text-xs text-muted-foreground mt-0.5">{n}</span>
                      ))}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {result.global_notes.map((n, i) => (
            <p key={i} className="text-xs text-muted-foreground">{n}</p>
          ))}
        </div>
      )}

      <div className="flex justify-end gap-2">
        {!result ? (
          <button type="button" disabled={busy || !config.trim()} onClick={() => run(false)} className="px-3 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity">
            {busy ? t("frigate_import.reading") : t("frigate_import.preview")}
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={() => { setResult(null); setError(null); }} className="px-3 py-1.5 text-sm rounded-md border border-border hover:bg-muted transition-colors">
              {t("frigate_import.start_over")}
            </button>
            <button type="button" disabled={busy || picked.size === 0} onClick={() => run(true)} className="px-3 py-1.5 text-sm rounded-md bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity">
              {busy ? t("frigate_import.importing") : t("frigate_import.import", { count: picked.size })}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
