"use client";

import { useState } from "react";
import {
  Badge, Button, Card, CardBody, CardHeader, Checkbox, Dialog, Field, IconButton,
  Input, Select, Skeleton, Spinner, Switch, Tabs, Textarea, Tooltip, cn,
  type Tone,
} from "@/design";
import { colors, contrastRatio, contrastPairs, type ThemeName } from "@/design/tokens";

const TONES: Tone[] = ["neutral", "accent", "success", "warning", "danger", "info"];
const SURFACE = ["background", "card", "card-elevated", "muted", "border", "border-subtle"];
const STATUS = ["accent", "success", "warning", "danger", "info"];

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function Showcase() {
  const [theme, setTheme] = useState<ThemeName>("dark");
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const [tab, setTab] = useState("overview");
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(true);
  const palette = colors[theme];

  return (
    <div
      ref={setWrapper}
      className={cn(theme === "light" && "light", "min-h-screen bg-background text-foreground")}
    >
      <main className="mx-auto max-w-5xl space-y-10 px-6 py-8">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">Nurby design library</h1>
            <p className="text-xs text-muted-foreground">
              Development preview. Usage rules: <code className="font-mono">src/design/README.md</code>
            </p>
          </div>
          <Tabs
            id="theme"
            label="Theme"
            value={theme}
            onChange={(v) => setTheme(v as ThemeName)}
            items={[{ id: "dark", label: "Dark" }, { id: "light", label: "Light" }]}
          />
        </header>

        <Section title="Color tokens" note="Swatches read from tokens.ts. Ratios are against the page background.">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
            {SURFACE.map((n) => (
              <div key={n} className="rounded-md border border-border p-2" style={{ background: `hsl(${palette[n]})` }}>
                <span className="font-mono text-nano text-foreground">{n}</span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            {STATUS.map((n) => {
              const text = palette[`${n}-text`];
              return (
                <div key={n} className="space-y-1 rounded-md border border-border bg-card p-2">
                  <div className="h-6 rounded" style={{ background: `hsl(${palette[n]})` }} />
                  <p className="text-xs font-medium" style={{ color: `hsl(${text})` }}>{n}-text</p>
                  <p className="font-mono text-nano text-muted-foreground">
                    {contrastRatio(text, palette.background).toFixed(1)}:1 on bg
                  </p>
                </div>
              );
            })}
          </div>
          <p className="text-caption text-muted-foreground">
            {contrastPairs.length} foreground/background pairs are checked against WCAG AA in tests for both themes.
          </p>
        </Section>

        <Section title="Type scale" note="9, 10 and 11px micro-labels get names; 12px and up use Tailwind's scale.">
          <div className="space-y-1">
            {[
              ["text-nano", "9px  Section eyebrow"],
              ["text-micro", "10px  Badge and chip text"],
              ["text-caption", "11px  Hints, meta, timestamps"],
              ["text-xs", "12px  Dense controls and body"],
              ["text-sm", "14px  Default body"],
              ["text-base", "16px  Dialog titles"],
              ["text-xl", "20px  Page titles"],
            ].map(([cls, sample]) => (
              <p key={cls} className={cn(cls, "flex items-baseline gap-3")}>
                <span className="w-24 shrink-0 font-mono text-nano text-muted-foreground">{cls}</span>
                {sample}
              </p>
            ))}
          </div>
        </Section>

        <Section title="Buttons" note="One primary per view. Danger only for destructive actions.">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="primary" loading>Saving</Button>
            <Button variant="outline" disabled>Disabled</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline">xs</Button>
            <Button size="sm" variant="outline">sm</Button>
            <Button size="md" variant="outline">md</Button>
            <Tooltip text="Refresh">
              <IconButton label="Refresh" variant="outline">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" /></svg>
              </IconButton>
            </Tooltip>
          </div>
        </Section>

        <Section title="Badges" note="Always include text; color alone is not a signal.">
          <div className="flex flex-wrap gap-2">
            {TONES.map((t) => <Badge key={t} tone={t} dot pulse={t === "danger"}>{t}</Badge>)}
          </div>
        </Section>

        <Section title="Form controls">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Camera name" hint="Shown on the dashboard.">
              {(p) => <Input placeholder="Front door" {...p} />}
            </Field>
            <Field label="RTSP URL" error="Enter a valid rtsp:// address.">
              {(p) => <Input defaultValue="http://nope" {...p} />}
            </Field>
            <Field label="Model">
              {(p) => <Select {...p}><option>Local vision model</option><option>Cloud model</option></Select>}
            </Field>
            <Field label="Notes">
              {(p) => <Textarea placeholder="Optional" {...p} />}
            </Field>
            <Checkbox label="Send a daily digest" description="Delivered at 8:00." defaultChecked />
            <Switch label="Record audio" description="Applies immediately." checked={on} onChange={(e) => setOn(e.target.checked)} />
          </div>
        </Section>

        <Section title="Card, tabs, loading">
          <Card>
            <CardHeader title="Front door" description="Last event 2 min ago" actions={<Badge tone="success" dot>Online</Badge>} />
            <CardBody className="space-y-3">
              <Tabs
                id="demo"
                label="Camera sections"
                value={tab}
                onChange={setTab}
                items={[{ id: "overview", label: "Overview" }, { id: "events", label: "Events", trailing: <Badge tone="accent">3</Badge> }, { id: "settings", label: "Settings" }]}
              />
              <div role="tabpanel" id={`demo-panel-${tab}`} aria-labelledby={`demo-tab-${tab}`} className="text-xs text-muted-foreground">
                Panel: {tab}
              </div>
              <div className="flex items-center gap-3">
                <Spinner label="Loading" />
                <Skeleton className="h-4 w-40" />
              </div>
            </CardBody>
          </Card>
        </Section>

        <Section title="Dialog" note="Escape closes, Tab is trapped, focus returns to the trigger.">
          <Button variant="outline" onClick={() => setOpen(true)}>Open dialog</Button>
          <Dialog
            open={open}
            onClose={() => setOpen(false)}
            container={wrapper}
            title="Delete this rule?"
            description="Alerts from this rule will stop immediately."
            footer={<>
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="danger" onClick={() => setOpen(false)}>Delete rule</Button>
            </>}
          >
            <Field label="Type the rule name to confirm">
              {(p) => <Input data-autofocus {...p} />}
            </Field>
          </Dialog>
        </Section>
      </main>
    </div>
  );
}
