// Shared types, constants, and helper utilities for the rules surface.
// Lifted verbatim from frontend/src/app/rules/page.tsx as part of the
// Wave 1 mechanical decomposition. No behavior changes.

import type React from "react";
import { humanizeTemplate } from "@/lib/rule-preview";
import { translate, type Locale } from "@/lib/i18n";

export const WEBRTC_URL =
  process.env.NEXT_PUBLIC_WEBRTC_URL || "http://localhost:8889";

export function extractStreamName(streamUrl: string): string {
  try {
    const path = streamUrl.replace(/\/+$/, "");
    const lastSlash = path.lastIndexOf("/");
    return lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
  } catch {
    return streamUrl;
  }
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  trigger_pattern: Record<string, unknown>;
  conditions: Record<string, unknown> | null;
  actions: Record<string, unknown> | Record<string, unknown>[];
  cooldown_seconds: number;
  severity?: string;
  // Product-default rules (camera content health) that Nurby installed.
  // The UI groups and badges them; they can be paused but not deleted.
  is_system?: boolean;
  snoozed_until?: string | null;
  created_at: string;
}

export interface EventEntry {
  id: string;
  rule_id: string | null;
  observation_id: string | null;
  recording_id?: string | null;
  fired_at: string;
  payload: Record<string, unknown> | null;
  acknowledged_at: string | null;
  action_status: string;
  action_error: string | null;
  action_type: string | null;
  acked_at?: string | null;
  acked_by_user_id?: string | null;
  acked_via?: string | null;
  muted_until?: string | null;
}

export interface Camera {
  id: string;
  name: string;
  status: string;
  stream_url?: string;
  width?: number;
  height?: number;
  detection_models?: { model: string; enabled?: boolean }[] | null;
}

export interface Person {
  id: string;
  display_name: string;
  relationship: string | null;
  photo_path: string | null;
}

// Minimal configured-VLM-provider shape for the builder's provider dropdowns
// (verify action + verify sequence step). Populated from GET /api/providers.
export interface ProviderOption {
  id: string;
  name: string;
  kind: string;
}

// Registered device instance (GET /api/devices/instances), trimmed to
// what the rule builder needs for the device action picker.
export interface DeviceOption {
  id: string;
  name: string;
}

export interface TriggerType {
  value: string;
  label: string;
  icon: (props: { className?: string }) => React.ReactElement;
  desc: string;
  accent: string;
  group: "vision" | "faces" | "motion" | "audio" | "spatial" | "system" | "traffic" | "any";
}

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

export type TelegramButtonAction = "ack" | "mute_event" | "snooze_rule" | "open";

export interface TelegramButton {
  label: string;
  action: TelegramButtonAction;
  duration_seconds?: number;
  url?: string;
}

export interface TelegramChannelOption {
  id: string;
  label: string;
  bot_username: string | null;
  chat_title: string | null;
  enabled: boolean;
  pairing_status: string;
  shared_with_household?: boolean;
  share_permissions?: "use" | "use_and_test";
  owned_by_me?: boolean;
  owner_display_name?: string | null;
}

// Minimal inline SVGs. 18px, stroke 1.75, currentColor.
export const Icon = {
  box: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" />
    </svg>
  ),
  user: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
    </svg>
  ),
  userCheck: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="m16 11 2 2 4-4" />
    </svg>
  ),
  userQ: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M17 11a2 2 0 1 1 3 1.7c-.4.3-1 .6-1 1.3" /><path d="M19 17h.01" />
    </svg>
  ),
  wave: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12c2 0 2-3 4-3s2 6 4 6 2-9 4-9 2 9 4 9 2-3 4-3" />
    </svg>
  ),
  speaker: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5 6 9H2v6h4l5 4z" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  ),
  clock: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
    </svg>
  ),
  tripwire: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 17 21 7" /><path d="m17 5 4 2-2 4" /><circle cx="6" cy="18" r="1.5" />
    </svg>
  ),
  camOff: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 2l20 20" /><path d="M9 5h6l2 3h3a1 1 0 0 1 1 1v8" /><path d="M4 8a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h13" /><circle cx="12" cy="13" r="3" />
    </svg>
  ),
  spark: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v18" /><path d="M3 12h18" /><path d="m5.6 5.6 12.8 12.8" /><path d="m18.4 5.6-12.8 12.8" />
    </svg>
  ),
  car: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 13l1.5-4.5A2 2 0 018.4 7h7.2a2 2 0 011.9 1.5L19 13m-14 0h14m-14 0v4m14-4v4M7 17v2m10-2v2" /><circle cx="7.5" cy="13.5" r="0.5" /><circle cx="16.5" cy="13.5" r="0.5" />
    </svg>
  ),
  parking: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 16V8h3.5a2.5 2.5 0 010 5H9" />
    </svg>
  ),
  reverse: ({ className }: { className?: string }) => (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 14l-4-4 4-4" /><path d="M5 10h11a4 4 0 014 4v2" />
    </svg>
  ),
};

export const TRIGGER_TYPES: TriggerType[] = [
  { value: "object_detected", label: "Object detected", icon: Icon.box,       desc: "Person, car, dog, package, or any YOLO class.", accent: "green",  group: "vision" },
  { value: "findanything",    label: "FindAnything",    icon: Icon.spark,     desc: "Describe anything to look for. Adds a motion gate + a visual-condition action. GPU-heavy, so it only runs when the trigger fires and is throttled by the cooldown.", accent: "amber", group: "vision" },
  { value: "vehicle_detected", label: "Vehicle / plate", icon: Icon.box,      desc: "A specific license plate, or any plate-identified vehicle.", accent: "amber", group: "vision" },
  { value: "face_detected",   label: "Face detected",   icon: Icon.user,      desc: "Any face visible in frame, known or not.",       accent: "blue",   group: "faces" },
  { value: "face_recognized", label: "Known face",      icon: Icon.userCheck, desc: "A specific person in your library.",              accent: "blue",   group: "faces" },
  { value: "face_unknown",    label: "Unknown face",    icon: Icon.userQ,     desc: "Someone not yet matched to a person.",            accent: "amber",  group: "faces" },
  { value: "motion",          label: "Motion",          icon: Icon.wave,      desc: "Pixel-level movement above a threshold.",         accent: "slate",  group: "motion" },
  { value: "audio_event",     label: "Audio event",     icon: Icon.speaker,   desc: "Baby cry, scream, glass, alarm, bark, gunshot.",  accent: "rose",   group: "audio" },
  { value: "clap_pattern",    label: "Clap pattern",    icon: Icon.speaker,   desc: "Two, three, or more claps in a row.",             accent: "rose",   group: "audio" },
  { value: "speech_phrase",   label: "Spoken phrase",   icon: Icon.speaker,   desc: "Fire when a phrase is said near a camera.",       accent: "rose",   group: "audio" },
  { value: "loitering",       label: "Loitering",       icon: Icon.clock,     desc: "Someone stays inside a zone too long.",           accent: "amber",  group: "spatial" },
  { value: "line_cross",      label: "Tripwire",        icon: Icon.tripwire,  desc: "A tracked object crosses a line.",                accent: "indigo", group: "spatial" },
  { value: "camera_offline",  label: "Camera offline",  icon: Icon.camOff,    desc: "A camera stops responding (tamper, power, network).", accent: "rose", group: "system" },
  { value: "camera_online",   label: "Camera recovered", icon: Icon.camOff,    desc: "A camera comes back after being offline.",        accent: "green",  group: "system" },
  { value: "camera_degraded", label: "Camera view degraded", icon: Icon.camOff, desc: "A connected view is frozen, obscured, or unexpectedly re-aimed.", accent: "rose", group: "system" },
  { value: "camera_recovered", label: "Camera view recovered", icon: Icon.camOff, desc: "A previously degraded camera view is healthy again.", accent: "green", group: "system" },
  { value: "incident_started", label: "Incident begins", icon: Icon.clock,     desc: "A new cluster of repeat sightings opens (same person/vehicle keeps appearing).", accent: "amber", group: "system" },
  { value: "incident_ended",  label: "Incident recap",  icon: Icon.clock,      desc: "An incident closes: fires once with duration, count, and an AI recap.", accent: "indigo", group: "system" },
  { value: "association_deviation", label: "Breaks a known pattern", icon: Icon.clock, desc: "A learned habit is broken: a different vehicle where one usually is, an odd hour, or one that normally happened by now has not.", accent: "amber", group: "system" },
  { value: "association_unauthorized", label: "Unauthorized use", icon: Icon.car, desc: "Someone used something restricted to declared operators. Nothing is inferred: an authorization has to have been declared.", accent: "rose", group: "system" },
  { value: "recurring_unknown", label: "Recurring unknown subject", icon: Icon.userQ, desc: "The same unresolved person or appearance has been seen on the configured number of distinct days; review it before assigning an identity.", accent: "amber", group: "system" },
  { value: "plate_list",      label: "Plate list",      icon: Icon.car,       desc: "Allow-list (alert on strangers) or block-list (alert on banned plates). Garage access control.", accent: "amber", group: "traffic" },
  { value: "parking_violation", label: "Parking spot",   icon: Icon.parking,   desc: "Reserve a spot for your plate. Alarm when anyone else parks there.", accent: "amber", group: "traffic" },
  { value: "wrong_way",       label: "Wrong way",       icon: Icon.reverse,   desc: "A vehicle drives against the allowed direction over a lane line.", accent: "rose", group: "traffic" },
  { value: "speed_over",      label: "Speeding",        icon: Icon.car,       desc: "Time a vehicle between two gate lines a known distance apart. Approximate, not for citations.", accent: "rose", group: "traffic" },
  { value: "red_light_cross", label: "Crossed on red",  icon: Icon.tripwire,  desc: "A vehicle crosses a line on red. Read the light from a signal zone, or set a red time window.", accent: "rose", group: "traffic" },
  { value: "crosswalk_violation", label: "Crosswalk blocked", icon: Icon.tripwire, desc: "A vehicle sits in a crosswalk zone while a pedestrian is in it.", accent: "rose", group: "traffic" },
  { value: "lane_occupancy", label: "Lane congestion", icon: Icon.car,       desc: "Alert when several vehicles back up in a lane zone (optionally only when stopped).", accent: "amber", group: "traffic" },
  { value: "any",             label: "Any observation", icon: Icon.spark,     desc: "Fire on every processed keyframe.",               accent: "slate",  group: "any" },
];

export const TRIGGER_ACCENTS: Record<string, { active: string; dot: string }> = {
  green:  { active: "border-green-500 bg-green-500/10 ring-green-500/40",  dot: "bg-green-500" },
  blue:   { active: "border-sky-500 bg-sky-500/10 ring-sky-500/40",        dot: "bg-sky-500" },
  amber:  { active: "border-amber-500 bg-amber-500/10 ring-amber-500/40",  dot: "bg-amber-500" },
  rose:   { active: "border-rose-500 bg-rose-500/10 ring-rose-500/40",     dot: "bg-rose-500" },
  indigo: { active: "border-indigo-500 bg-indigo-500/10 ring-indigo-500/40", dot: "bg-indigo-500" },
  slate:  { active: "border-slate-400 bg-slate-400/10 ring-slate-400/40",  dot: "bg-slate-400" },
};

export const AUDIO_LABELS = [
  { value: "baby_cry", label: "Baby cry" },
  { value: "crying", label: "Crying / sobbing" },
  { value: "scream", label: "Scream / shout" },
  { value: "speech", label: "Speech" },
  { value: "glass_break", label: "Glass break" },
  { value: "alarm", label: "Alarm / siren" },
  { value: "bark", label: "Dog bark" },
  { value: "gunshot", label: "Gunshot / explosion" },
];

export const OBJECT_LABELS = [
  "person", "car", "truck", "bicycle", "motorcycle",
  "dog", "cat", "bird", "backpack", "handbag",
  "suitcase", "umbrella",
];

export const ACTION_TYPES = [
  { value: "webhook", label: "Webhook" },
  { value: "api_call", label: "API Call" },
  { value: "broadcast", label: "WebSocket broadcast" },
  { value: "notify", label: "Notification" },
  { value: "email", label: "Email" },
  { value: "telegram", label: "Telegram" },
  { value: "vlm_call", label: "VLM Call" },
  { value: "verify", label: "Verify with AI" },
  { value: "locate", label: "Visual condition (FindAnything)" },
  { value: "device", label: "Device" },
  { value: "speak", label: "Speak on camera" },
];

export const TELEGRAM_TEMPLATE_VARS = [
  { key: "rule_name", desc: "Name of the rule that fired" },
  { key: "camera_name", desc: "Camera that produced the observation" },
  { key: "timestamp_local", desc: "Time of the observation in the camera's timezone" },
  { key: "vlm_description", desc: "Scene description from the VLM, if any" },
  { key: "detections_summary", desc: "Compact list of objects and faces detected" },
  { key: "observation_id", desc: "Database id of the observation" },
  { key: "event_id", desc: "Database id of the fired event" },
  { key: "event_url", desc: "Web UI deep link to the event (needs public base URL)" },
  { key: "recording_url", desc: "Direct link to the footage clip covering the alert" },
  { key: "thumbnail_url", desc: "Link to the observation thumbnail image" },
];

export const TELEGRAM_BUTTON_ACTION_OPTIONS: { value: TelegramButtonAction; label: string }[] = [
  { value: "ack", label: "Acknowledge" },
  { value: "mute_event", label: "Mute event" },
  { value: "snooze_rule", label: "Snooze rule" },
  { value: "open", label: "Open URL" },
];

export const TELEGRAM_DEFAULT_TEMPLATE =
  "🔔 {rule_name}\n📷 {camera_name} at {timestamp_local}\n\n{vlm_description}";

export const TELEGRAM_DEFAULT_BUTTONS: TelegramButton[] = [
  { label: "✓ Acknowledge", action: "ack" },
  { label: "🔕 Mute 10 min", action: "mute_event", duration_seconds: 600 },
  { label: "💤 Snooze rule 1h", action: "snooze_rule", duration_seconds: 3600 },
  { label: "📺 View clip", action: "open", url: "{event_url}" },
];

export const TELEGRAM_BUTTON_DURATION_DEFAULTS: Record<TelegramButtonAction, number | undefined> = {
  ack: undefined,
  mute_event: 600,
  snooze_rule: 3600,
  open: undefined,
};

export function isValidHttpUrlOrTemplate(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes("{") && trimmed.includes("}")) return true;
  return trimmed.startsWith("http://") || trimmed.startsWith("https://");
}

export const VLM_PROVIDERS = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "gemini", label: "Gemini" },
  { value: "ollama", label: "Ollama" },
];

export const VLM_SCHEMA_PRESETS: Record<string, string> = {
  threat: JSON.stringify(
    {
      type: "object",
      properties: {
        level: { type: "string", enum: ["low", "medium", "high"] },
        reason: { type: "string" },
      },
      required: ["level", "reason"],
    },
    null,
    2,
  ),
  notify: JSON.stringify(
    {
      type: "object",
      properties: {
        notify: { type: "boolean" },
        reason: { type: "string" },
      },
      required: ["notify", "reason"],
    },
    null,
    2,
  ),
  intent: JSON.stringify(
    {
      type: "object",
      properties: {
        intent: { type: "string", enum: ["delivery", "visitor", "intruder", "unknown"] },
        confidence: { type: "number" },
      },
      required: ["intent", "confidence"],
    },
    null,
    2,
  ),
  entities: JSON.stringify(
    {
      type: "object",
      properties: {
        people: { type: "integer" },
        vehicles: { type: "integer" },
        animals: { type: "integer" },
      },
      required: ["people", "vehicles", "animals"],
    },
    null,
    2,
  ),
};

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

export const AUTH_TYPES = [
  { value: "none", label: "No auth" },
  { value: "bearer", label: "Bearer token" },
  { value: "api_key", label: "API key header" },
  { value: "basic", label: "Basic auth" },
];

export const TEMPLATE_VARIABLES = [
  { key: "event_id", desc: "Event UUID" },
  { key: "rule_name", desc: "Rule name" },
  { key: "camera_id", desc: "Camera UUID" },
  { key: "timestamp", desc: "ISO timestamp" },
  { key: "motion_score", desc: "Motion score (0-1)" },
  { key: "object_detections", desc: "Detection results (object)" },
  { key: "person_detections", desc: "Face results (object)" },
  { key: "vlm_description", desc: "VLM scene description" },
  { key: "confidence", desc: "VLM confidence" },
  { key: "observation_id", desc: "Observation UUID" },
  { key: "camera_name", desc: "Camera name" },
  { key: "recording_url", desc: "Direct link to the footage clip" },
  { key: "thumbnail_url", desc: "Observation thumbnail image link" },
  { key: "event_url", desc: "Web UI deep link to the event" },
];

export const DEFAULT_PAYLOAD_TEMPLATE = `{
  "event": "{{rule_name}}",
  "camera": "{{camera_name}}",
  "timestamp": "{{timestamp}}",
  "description": "{{vlm_description}}",
  "detections": "{{object_detections}}",
  "recording_url": "{{recording_url}}",
  "thumbnail_url": "{{thumbnail_url}}"
}`;

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];
export const WEEKEND = ["sat", "sun"];

// Populated by the page so describeTrigger can resolve ids to names.
export const personLookup = new Map<string, string>();
export const cameraLookup = new Map<string, string>();
export const deviceLookup = new Map<string, string>();

export function describeTrigger(pattern: Record<string, unknown>): string {
  const t = pattern.type as string;
  if (t === "object_detected") {
    const label = pattern.label as string | undefined;
    const mf = pattern.min_frames as number | undefined;
    const held = mf && mf > 1 ? `, held for ${mf} frames` : "";
    return label ? `When "${label}" detected${held}` : `When any object detected${held}`;
  }
  if (t === "vehicle_detected") {
    const plate = pattern.plate as string | undefined;
    if (plate) return `When plate "${plate}" is seen`;
    if (pattern.identified_only) return "When a plate-identified vehicle is seen";
    return "When any vehicle is seen";
  }
  if (t === "plate_list") {
    const mode = (pattern.mode as string) || "blacklist";
    const plates = (pattern.plates as string[] | undefined) || [];
    const n = plates.length;
    if (mode === "whitelist") {
      return n
        ? `When a vehicle NOT on the allow-list (${n} plate${n === 1 ? "" : "s"}) is seen`
        : "When any unlisted vehicle is seen";
    }
    return n
      ? `When a blocked plate (${n} listed) is seen`
      : "When a blocked plate is seen";
  }
  if (t === "parking_violation") {
    const spot = (pattern.spot_zone as string) || "a reserved spot";
    const reserved = (pattern.reserved_plates as string[] | undefined) || [];
    return reserved.length
      ? `When a vehicle other than ${reserved.join(", ")} parks in "${spot}"`
      : `When any vehicle parks in "${spot}"`;
  }
  if (t === "wrong_way") {
    const who = (pattern.label as string) || "a vehicle";
    return `When ${who} drives the wrong way over the lane line`;
  }
  if (t === "speed_over") {
    const min = pattern.min_speed_kmh as number | undefined;
    const who = (pattern.label as string) || "a vehicle";
    return min ? `When ${who} crosses the gates over ${min} km/h` : `When ${who} crosses the speed gates`;
  }
  if (t === "red_light_cross") {
    const sig = pattern.signal_zone as string | undefined;
    if (sig) return `When a vehicle crosses the line while "${sig}" reads red`;
    const ra = pattern.red_after as string | undefined;
    const rb = pattern.red_before as string | undefined;
    const win = ra && rb ? ` between ${ra} and ${rb}` : "";
    return `When a vehicle crosses the line during the red window${win}`;
  }
  if (t === "crosswalk_violation") {
    const zone = (pattern.crosswalk_zone as string) || "the crosswalk";
    return `When a vehicle sits in "${zone}" while a pedestrian is in it`;
  }
  if (t === "lane_occupancy") {
    const zone = (pattern.lane_zone as string) || "a lane";
    const n = (pattern.min_vehicles as number | undefined) || 3;
    const stat = pattern.require_stationary ? " stopped" : "";
    return `When ${n}+${stat} vehicles back up in "${zone}"`;
  }
  if (t === "face_detected") return "When any face detected";
  if (t === "face_recognized") {
    const pid = pattern.person_id as string | undefined;
    if (!pid) return "When any known face recognized";
    const person = personLookup.get(pid);
    if (person) return `When ${person} recognized`;
    // AI-generated rules can carry a hallucinated person_id; a raw slice of
    // junk like "<person uuid>" reads as broken markup in the preview.
    const short = /^[0-9a-f]{8}-/i.test(pid) ? pid.slice(0, 8) : "(not in your library)";
    return `When person ${short} recognized`;
  }
  if (t === "face_unknown") return "When unknown face detected";
  if (t === "motion") {
    const ms = pattern.min_score as number | undefined;
    return ms ? `When motion score >= ${ms}` : "When motion detected";
  }
  if (t === "audio_event") {
    const label = pattern.label as string | undefined;
    const match = AUDIO_LABELS.find((a) => a.value === label);
    return label ? `When ${match?.label || label} heard` : "When any audio event";
  }
  if (t === "loitering") {
    const cid = pattern.camera_id as string | undefined;
    const zone = pattern.zone_name as string | undefined;
    const secs = pattern.threshold_seconds as number | undefined;
    const who = pattern.label as string | undefined;
    const subject = who ? `a ${who}` : "someone";
    const secText = secs ? ` > ${secs}s` : "";
    if (cid) {
      const camName = cameraLookup.get(cid) || cid.slice(0, 8);
      return `When ${subject} loiters on ${camName}${secText}`;
    }
    if (zone) return `When ${subject} loiters in "${zone}"${secText}`;
    return `When ${subject} loiters${secText}`;
  }
  if (t === "line_cross") {
    const cid = pattern.camera_id as string | undefined;
    const zone = pattern.zone_name as string | undefined;
    const dir = pattern.direction as string | undefined;
    const who = pattern.label as string | undefined;
    const dirText = dir && dir !== "any" ? ` (${dir})` : "";
    const subject = who ? `a ${who}` : "a tracked object";
    if (cid) {
      const camName = cameraLookup.get(cid) || cid.slice(0, 8);
      return `When ${subject} crosses tripwire on ${camName}${dirText}`;
    }
    if (zone) return `When tripwire "${zone}" crossed${dirText}`;
    return `When any tripwire crossed${dirText}`;
  }
  if (t === "incident_started" || t === "incident_ended") {
    const kind = pattern.signature_kind as string | undefined;
    const what = kind ? `a ${kind} incident` : "an incident";
    return t === "incident_started"
      ? `When ${what} begins`
      : `When ${what} ends (with recap)`;
  }
  if (["camera_offline", "camera_online", "camera_degraded", "camera_recovered"].includes(t)) {
    const cid = pattern.camera_id as string | undefined;
    const what = t === "camera_offline" ? "goes offline" : t === "camera_online" ? "comes back online" : t === "camera_degraded" ? "has a degraded view" : "has a recovered view";
    if (cid) {
      const camName = cameraLookup.get(cid) || cid.slice(0, 8);
      return `When ${camName} ${what}`;
    }
    return `When any camera ${what}`;
  }
  if (t === "any") return "On every observation";
  return "Unknown trigger";
}

// Display-time substitution lives in @/lib/rule-preview (shared by every
// surface that renders a rule template as a sentence). Re-exported here
// for the rules components that import it from this module.
export { humanizeTemplate };

export function describeActions(actions: Record<string, unknown> | Record<string, unknown>[], ruleName?: string): string {
  const list = Array.isArray(actions) ? actions : [actions];
  return list
    .map((a) => {
      if (a.type === "webhook") {
        const hasAuth = !!(a.auth as Record<string, unknown> | undefined);
        return `POST to ${(a.url as string) || "..."}${hasAuth ? " (authenticated)" : ""}`;
      }
      if (a.type === "api_call") {
        const method = (a.method as string) || "POST";
        const hasAuth = !!(a.auth as Record<string, unknown> | undefined);
        return `${method} ${(a.url as string) || "..."}${hasAuth ? " (authenticated)" : ""}`;
      }
      if (a.type === "broadcast") return "Broadcast via WebSocket";
      if (a.type === "notify") return `Notify. "${humanizeTemplate((a.message as string) || "...", ruleName)}"`;
      if (a.type === "email") return `Email to ${(a.to as string) || "..."}`;
      if (a.type === "telegram") {
        const cid = (a.channel_id as string) || "";
        return cid ? `Telegram via channel ${cid.slice(0, 8)}` : "Telegram (no channel selected)";
      }
      if (a.type === "verify") {
        const q = (a.question as string) || "...";
        return `confirm with AI that ${q}`;
      }
      if (a.type === "device") {
        const did = (a.device_id as string) || "";
        if (!did) return "fire device (none selected)";
        return `fire device ${deviceLookup.get(did) || did.slice(0, 8)}`;
      }
      if (a.type === "speak") {
        const text = ((a.text as string) || "").trim();
        if (!text) return "speak (nothing set)";
        const short = text.length > 40 ? `${text.slice(0, 40)}...` : text;
        return `say "${short}"`;
      }
      return String(a.type);
    })
    .join(", ");
}

export function formatCooldown(seconds: number): string {
  if (seconds <= 0) return "";
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes === 1) return "1 minute";
  return `${minutes} minutes`;
}

export function resolveCameraNames(camIds: string[], cameras: Camera[]): string {
  if (camIds.length === 0) return "any camera";
  const names = camIds.map((cid) => {
    const cam = cameras.find((c) => c.id === cid);
    return cam ? cam.name : cid.slice(0, 8);
  });
  return names.join(", ");
}

export function describeSchedule(
  days: string[] | undefined,
  timeAfter: string | undefined,
  timeBefore: string | undefined,
): string {
  const scheduleParts: string[] = [];
  if (days && days.length > 0 && days.length < 7) {
    const isWeekdays = WEEKDAYS.every((d) => days.includes(d)) && days.length === 5;
    const isWeekend = WEEKEND.every((d) => days.includes(d)) && days.length === 2;
    if (isWeekdays) scheduleParts.push("on weekdays");
    else if (isWeekend) scheduleParts.push("on weekends");
    else scheduleParts.push(`on ${days.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(", ")}`);
  }
  if (timeAfter || timeBefore) {
    scheduleParts.push(`between ${timeAfter || "00:00"} and ${timeBefore || "23:59"}`);
  }
  return scheduleParts.join(" ");
}

export function composeSummary(
  trigger: string,
  cameraLabel: string,
  schedule: string,
  actionLabel: string,
  cooldownSeconds: number,
): string {
  const parts = [trigger, `on ${cameraLabel}`];
  if (schedule) parts.push(schedule);
  parts.push(actionLabel);
  let sentence = parts.join(", ") + ".";
  if (cooldownSeconds > 0) {
    sentence += ` Cooldown. ${formatCooldown(cooldownSeconds)}.`;
  }
  return sentence;
}

// ── Rule test + replay shapes (mirror shared/schemas.py) ──

export interface RulePayload {
  name: string;
  enabled: boolean;
  trigger_pattern: Record<string, unknown>;
  conditions: Record<string, unknown> | null;
  actions: Record<string, unknown> | Record<string, unknown>[];
  cooldown_seconds: number;
}

export interface RuleTestActionPreview {
  index: number;
  action_type: string;
  rendered_action: Record<string, unknown>;
}

export interface RuleTestResponse {
  matched: boolean;
  reason: string;
  matched_trigger: boolean;
  matched_conditions: boolean;
  schedule_blocked: boolean;
  cooldown_active: boolean;
  synthesized_observation: Record<string, unknown>;
  would_fire: RuleTestActionPreview[];
  // Non-fatal problems, e.g. camera/person ids that match no row.
  warnings?: string[];
}

export interface RuleTestAlertResult {
  index: number;
  action_type: string;
  status: string;
  detail?: string | null;
}

export interface RuleTestAlertResponse {
  synthetic: boolean;
  message: string;
  results: RuleTestAlertResult[];
}

export interface RuleReplaySample {
  observation_id: string;
  timestamp: string;
  camera_id: string | null;
  thumbnail_path: string | null;
  snippet: string | null;
}

export interface RuleReplayResponse {
  rule_id: string;
  hours: number;
  scanned: number;
  matched: number;
  first_matched_at: string | null;
  last_matched_at: string | null;
  samples: RuleReplaySample[];
}

// ── Multi-action chain. ActionDraft union ──
//
// Each card in the action chain editor holds a draft of one action.
// Drafts are converted to the dict shape the backend expects at submit
// time (see `draftToDict` in this file and `buildPayload` in RuleModal).
// The discriminated union here mirrors the action shapes accepted by
// `_validate_action_chain` in `shared/schemas.py`.

export type ActionType =
  | "webhook"
  | "api_call"
  | "broadcast"
  | "notify"
  | "email"
  | "telegram"
  | "vlm_call"
  | "verify"
  | "locate"
  | "device"
  | "speak";

export interface WebhookDraft {
  type: "webhook" | "api_call";
  url: string;
  method: string;
  authType: string;
  authToken: string;
  authHeader: string;
  authKey: string;
  authUser: string;
  authPass: string;
  // Optional HMAC signing secret. When set, Nurby signs the request
  // body with HMAC-SHA256 in the X-Nurby-Signature header.
  secret: string;
  useCustomPayload: boolean;
  payloadTemplate: string;
  payloadError: string;
}
export interface BroadcastDraft {
  type: "broadcast";
  useCustomPayload: boolean;
  payloadTemplate: string;
  payloadError: string;
}
export interface NotifyDraft {
  type: "notify";
  message: string;
  severity: string;
}
export interface EmailDraft {
  type: "email";
  to: string;
  subject: string;
  body: string;
}
export interface TelegramDraft {
  type: "telegram";
  channelId: string;
  template: string;
  silent: boolean;
  includeThumbnail: boolean;
  buttons: TelegramButton[];
  defaultsApplied: boolean;
}
export interface VlmCallDraft {
  type: "vlm_call";
  provider: string;
  model: string;
  system: string;
  prompt: string;
  attachImage: boolean;
  useSchema: boolean;
  schemaText: string;
  output: string;
  maxRetries: string;
  onError: string;
  timeoutMs: string;
}

export interface VerifyDraft {
  type: "verify";
  question: string;
  minConfidence: number;
  onFail: "stop" | "continue";
  providerId?: string;
}

// FindAnything "Visual condition": runs the grounding model on the triggering
// frame after a cheap trigger fires. There is no confidence slider (the model
// has no calibrated score); instead `requireCorroboration` gates a located box
// on overlapping a real detection (design §6).
export interface LocateDraft {
  type: "locate";
  prompt: string;
  onFail: "stop" | "continue";
  requireCorroboration: boolean;
  minOverlap: number;
  output: string;
}

// Fire a registered device instance (Settings → Devices). The backend
// resolves device_id to the stored endpoint + secret; `extras` is merged
// into the rendered payload.
export interface DeviceDraft {
  type: "device";
  device_id: string;
  extrasJson: string;
  extrasError: string;
}

// A camera saying something out loud. camera_id empty means "whichever
// camera triggered the rule", which is what a household almost always
// wants and saves picking the same camera twice.
export interface SpeakDraft {
  type: "speak";
  camera_id: string;
  text: string;
  voice: string;
  volume: string;
}

export type ActionDraft =
  | WebhookDraft
  | BroadcastDraft
  | NotifyDraft
  | EmailDraft
  | TelegramDraft
  | VlmCallDraft
  | VerifyDraft
  | LocateDraft
  | DeviceDraft
  | SpeakDraft;

export const MAX_ACTIONS_PER_RULE = 8;

// Build a fresh draft for a given type. Used when adding a new action
// card or switching a card's type. Drafts must be self-contained so a
// type switch fully wipes prior-type fields.
export function defaultDraftForType(type: ActionType): ActionDraft {
  switch (type) {
    case "webhook":
    case "api_call":
      return {
        type,
        url: "",
        method: "POST",
        authType: "none",
        authToken: "",
        authHeader: "X-API-Key",
        authKey: "",
        authUser: "",
        authPass: "",
        secret: "",
        useCustomPayload: false,
        payloadTemplate: "",
        payloadError: "",
      };
    case "broadcast":
      return { type, useCustomPayload: false, payloadTemplate: "", payloadError: "" };
    case "notify":
      return { type, message: "", severity: "info" };
    case "email":
      return { type, to: "", subject: "", body: "" };
    case "telegram":
      return {
        type,
        channelId: "",
        template: TELEGRAM_DEFAULT_TEMPLATE,
        silent: false,
        includeThumbnail: false,
        buttons: [...TELEGRAM_DEFAULT_BUTTONS],
        defaultsApplied: true,
      };
    case "vlm_call":
      return {
        type,
        provider: "openai",
        model: "gpt-4o-mini",
        system: "{{defaults.system}}",
        prompt: "Describe the scene. Focus on people, vehicles, and unusual activity.",
        attachImage: true,
        useSchema: false,
        schemaText: VLM_SCHEMA_PRESETS.threat,
        output: "result",
        maxRetries: "1",
        onError: "continue",
        timeoutMs: "20000",
      };
    case "verify":
      return {
        type,
        question: "",
        minConfidence: 0.6,
        onFail: "stop",
      };
    case "locate":
      return {
        type,
        prompt: "",
        onFail: "stop",
        requireCorroboration: false,
        minOverlap: 0.1,
        output: "loc",
      };
    case "device":
      return { type, device_id: "", extrasJson: "", extrasError: "" };
    case "speak":
      return { type, camera_id: "", text: "", voice: "", volume: "" };
  }
}

// Hydrate a draft from a backend action dict (one entry from
// rule.actions). Mirrors the field mapping that lived in the old
// RuleModal hydrate block.
export function dictToDraft(raw: Record<string, unknown>): ActionDraft {
  const t = (raw?.type as ActionType) || "notify";
  switch (t) {
    case "webhook":
    case "api_call": {
      const auth = (raw.auth as Record<string, string> | undefined) || undefined;
      const pt = raw.payload_template;
      return {
        type: t,
        url: (raw.url as string) || "",
        method: (raw.method as string) || "POST",
        authType: auth?.type || "none",
        authToken: auth?.token || "",
        authHeader: auth?.header || "X-API-Key",
        authKey: auth?.key || "",
        authUser: auth?.username || "",
        authPass: auth?.password || "",
        secret: (raw.secret as string) || "",
        useCustomPayload: !!pt,
        payloadTemplate: pt ? JSON.stringify(pt, null, 2) : "",
        payloadError: "",
      };
    }
    case "broadcast": {
      const pt = raw.payload_template;
      return {
        type: "broadcast",
        useCustomPayload: !!pt,
        payloadTemplate: pt ? JSON.stringify(pt, null, 2) : "",
        payloadError: "",
      };
    }
    case "notify":
      return {
        type: "notify",
        message: (raw.message as string) || "",
        severity: (raw.severity as string) || "info",
      };
    case "email":
      return {
        type: "email",
        to: (raw.to as string) || "",
        subject: (raw.subject as string) || "",
        body: (raw.body as string) || "",
      };
    case "telegram": {
      const existingButtons = Array.isArray(raw.buttons)
        ? (raw.buttons as TelegramButton[])
        : [];
      return {
        type: "telegram",
        channelId: (raw.channel_id as string) || "",
        template: (raw.template as string) || TELEGRAM_DEFAULT_TEMPLATE,
        silent: Boolean(raw.silent),
        includeThumbnail: Boolean(raw.include_thumbnail),
        buttons: existingButtons,
        defaultsApplied: true,
      };
    }
    case "vlm_call":
      return {
        type: "vlm_call",
        provider: (raw.provider as string) || "openai",
        model: (raw.model as string) || "gpt-4o-mini",
        system: (raw.system as string) || "{{defaults.system}}",
        prompt:
          (raw.prompt as string) ||
          "Describe the scene. Focus on people, vehicles, and unusual activity.",
        attachImage: raw.attach_image !== false,
        useSchema: !!raw.response_schema,
        schemaText: raw.response_schema
          ? JSON.stringify(raw.response_schema, null, 2)
          : VLM_SCHEMA_PRESETS.threat,
        output: (raw.output as string) || "result",
        maxRetries: raw.max_retries != null ? String(raw.max_retries) : "1",
        onError: (raw.on_error as string) || "continue",
        timeoutMs: raw.timeout_ms != null ? String(raw.timeout_ms) : "20000",
      };
    case "verify": {
      const mc = raw.min_confidence;
      const onFail = raw.on_fail === "continue" ? "continue" : "stop";
      return {
        type: "verify",
        question: (raw.question as string) || "",
        minConfidence: typeof mc === "number" ? mc : 0.6,
        onFail,
        providerId: (raw.provider_id as string) || "",
      };
    }
    case "locate": {
      const mo = raw.min_overlap;
      const onFail = raw.on_fail === "continue" ? "continue" : "stop";
      return {
        type: "locate",
        prompt: (raw.prompt as string) || "",
        onFail,
        requireCorroboration: raw.require_corroboration === true,
        minOverlap: typeof mo === "number" ? mo : 0.1,
        output: (raw.output as string) || "loc",
      };
    }
    case "speak": {
      return {
        type: "speak",
        camera_id: (raw.camera_id as string) || "",
        text: (raw.text as string) || "",
        voice: (raw.voice as string) || "",
        volume: raw.volume === undefined || raw.volume === null ? "" : String(raw.volume),
      };
    }
    case "device": {
      const extras = raw.extras;
      return {
        type: "device",
        device_id: (raw.device_id as string) || "",
        extrasJson:
          extras && typeof extras === "object"
            ? JSON.stringify(extras, null, 2)
            : "",
        extrasError: "",
      };
    }
  }
  // Fallback. Unknown type. Coerce to notify.
  return defaultDraftForType("notify");
}

// Convert a draft to the dict shape posted to the backend.
export function draftToDict(d: ActionDraft): Record<string, unknown> {
  if (d.type === "webhook" || d.type === "api_call") {
    const action: Record<string, unknown> = { type: d.type, url: d.url };
    if (d.type === "api_call") action.method = d.method;
    if (d.authType !== "none") {
      const auth: Record<string, string> = { type: d.authType };
      if (d.authType === "bearer") auth.token = d.authToken;
      if (d.authType === "api_key") {
        auth.header = d.authHeader;
        auth.key = d.authKey;
      }
      if (d.authType === "basic") {
        auth.username = d.authUser;
        auth.password = d.authPass;
      }
      action.auth = auth;
    }
    if (d.secret.trim()) action.secret = d.secret.trim();
    if (d.useCustomPayload && d.payloadTemplate.trim()) {
      try {
        action.payload_template = JSON.parse(d.payloadTemplate);
      } catch {
        /* caught at submit validation */
      }
    }
    return action;
  }
  if (d.type === "broadcast") {
    const action: Record<string, unknown> = { type: "broadcast" };
    if (d.useCustomPayload && d.payloadTemplate.trim()) {
      try {
        action.payload_template = JSON.parse(d.payloadTemplate);
      } catch {
        /* caught at submit validation */
      }
    }
    return action;
  }
  if (d.type === "notify") {
    return {
      type: "notify",
      message: d.message || "Rule '{rule_name}' triggered",
      severity: d.severity,
    };
  }
  if (d.type === "email") {
    return {
      type: "email",
      to: d.to,
      subject: d.subject || "Nurby alert. {{rule_name}}",
      body: d.body || "Rule {{rule_name}} fired at {{timestamp}}",
    };
  }
  if (d.type === "telegram") {
    const action: Record<string, unknown> = {
      type: "telegram",
      channel_id: d.channelId,
      template: d.template,
      silent: d.silent,
      include_thumbnail: d.includeThumbnail,
    };
    if (d.buttons.length > 0) {
      action.buttons = d.buttons.map((b) => {
        const out: Record<string, unknown> = { label: b.label, action: b.action };
        if (b.action === "open") out.url = b.url || "{event_url}";
        if (b.action === "mute_event" || b.action === "snooze_rule") {
          if (b.duration_seconds && b.duration_seconds > 0) {
            out.duration_seconds = b.duration_seconds;
          }
        }
        return out;
      });
    }
    return action;
  }
  if (d.type === "vlm_call") {
    const action: Record<string, unknown> = {
      type: "vlm_call",
      provider: d.provider,
      model: d.model,
      system: d.system,
      prompt: d.prompt,
      attach_image: d.attachImage,
      output: d.output || "result",
      max_retries: parseInt(d.maxRetries) || 1,
      on_error: d.onError,
      timeout_ms: parseInt(d.timeoutMs) || 20000,
    };
    if (d.useSchema && d.schemaText.trim()) {
      try {
        action.response_schema = JSON.parse(d.schemaText);
      } catch {
        /* caught at submit */
      }
    }
    return action;
  }
  if (d.type === "verify") {
    const action: Record<string, unknown> = {
      type: "verify",
      question: d.question,
      min_confidence: d.minConfidence,
      on_fail: d.onFail,
    };
    if (d.providerId && d.providerId.trim()) {
      action.provider_id = d.providerId.trim();
    }
    return action;
  }
  if (d.type === "locate") {
    return {
      type: "locate",
      prompt: d.prompt,
      on_fail: d.onFail,
      require_corroboration: d.requireCorroboration,
      min_overlap: d.minOverlap,
      output: d.output || "loc",
    };
  }
  if (d.type === "speak") {
    const action: Record<string, unknown> = { type: "speak", text: d.text };
    // Omitted rather than sent empty: the backend reads a missing
    // camera_id as "the camera that triggered the rule".
    if (d.camera_id) action.camera_id = d.camera_id;
    if (d.voice) action.voice = d.voice;
    if (d.volume.trim()) action.volume = Number(d.volume);
    return action;
  }
  if (d.type === "device") {
    const action: Record<string, unknown> = {
      type: "device",
      device_id: d.device_id,
    };
    if (d.extrasJson.trim()) {
      try {
        const extras = JSON.parse(d.extrasJson);
        if (extras && typeof extras === "object" && !Array.isArray(extras) && Object.keys(extras).length > 0) {
          action.extras = extras;
        }
      } catch {
        /* surfaced as extrasError in the editor + validateActionDraft */
      }
    }
    return action;
  }
  // Unreachable. All union members handled above.
  return { type: (d as ActionDraft).type };
}

// Regex mirrors services/events/templates.py `_TOKEN_RE`. Returns
// the dotted paths inside every `{{name.path}}` token in a string.
const VAR_TOKEN_RE = /\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}/g;

export function collectRefsFromValue(value: unknown): string[] {
  const refs: string[] = [];
  const walk = (v: unknown) => {
    if (v == null) return;
    if (typeof v === "string") {
      let m: RegExpExecArray | null;
      VAR_TOKEN_RE.lastIndex = 0;
      while ((m = VAR_TOKEN_RE.exec(v))) refs.push(m[1]);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    if (typeof v === "object") {
      for (const x of Object.values(v as Record<string, unknown>)) walk(x);
    }
  };
  walk(value);
  return refs;
}

// Walk the chain left-to-right. For each action, collect every
// `{{vars.NAME.*}}` reference and reject if NAME was not declared as
// an `output` by an earlier vlm_call. Mirrors the server-side check in
// `_validate_action_chain`. Returns the index + message of the first
// offending card, or null if the chain is clean.
export function validateActionChainRefs(
  drafts: ActionDraft[],
  locale: Locale | string = "en",
): { index: number; message: string } | null {
  const known = new Set<string>();
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const dict = draftToDict(d);
    const refs = collectRefsFromValue(dict);
    for (const ref of refs) {
      if (!ref.startsWith("vars.")) continue;
      const tail = ref.slice("vars.".length);
      const name = tail.split(".", 1)[0];
      if (!known.has(name)) {
        return {
          index: i,
          message: translate(locale, "rules.validation.vars_before_declaration", { name }),
        };
      }
    }
    if (d.type === "vlm_call" && d.output) {
      known.add(d.output);
    }
    if (d.type === "locate" && d.output) {
      known.add(d.output);
    }
  }
  return null;
}

// Validate a single action draft. Returns the first problem as a short
// message, or null when the card is valid. Used to surface errors
// inline on each card instead of one string at the bottom of the form.
export function validateActionDraft(d: ActionDraft, locale: Locale | string = "en"): string | null {
  if (d.type === "webhook" || d.type === "api_call") {
    if (!d.url.trim()) return translate(locale, "rules.validation.url_required");
    if (d.useCustomPayload && d.payloadTemplate.trim()) {
      try {
        JSON.parse(d.payloadTemplate);
      } catch {
        return translate(locale, "rules.validation.payload_json");
      }
    }
    return null;
  }
  if (d.type === "broadcast") {
    if (d.useCustomPayload && d.payloadTemplate.trim()) {
      try {
        JSON.parse(d.payloadTemplate);
      } catch {
        return translate(locale, "rules.validation.payload_json");
      }
    }
    return null;
  }
  if (d.type === "email") {
    if (!d.to.trim()) return translate(locale, "rules.validation.recipient_email_required");
    return null;
  }
  if (d.type === "telegram") {
    if (!d.channelId) return translate(locale, "rules.validation.telegram_channel_required");
    if (!d.template.trim()) return translate(locale, "rules.validation.message_template_required");
    if (d.buttons.length > 4) return translate(locale, "rules.validation.telegram_button_limit");
    for (let j = 0; j < d.buttons.length; j++) {
      const b = d.buttons[j];
      if (!b.label.trim()) return translate(locale, "rules.validation.button_label_required", { index: j + 1 });
      if (b.action === "open" && (!b.url || !isValidHttpUrlOrTemplate(b.url))) {
        return translate(locale, "rules.validation.button_url_invalid", { index: j + 1 });
      }
      if (
        (b.action === "mute_event" || b.action === "snooze_rule") &&
        b.duration_seconds !== undefined &&
        (b.duration_seconds < 60 || b.duration_seconds > 24 * 3600)
      ) {
        return translate(locale, "rules.validation.button_duration_range", { index: j + 1 });
      }
    }
    return null;
  }
  if (d.type === "locate") {
    if (!d.prompt.trim()) return translate(locale, "rules.validation.locate_prompt_required");
    return null;
  }
  if (d.type === "speak") {
    if (!d.text.trim()) return translate(locale, "rules.validation.speak_text_required");
    if (d.volume.trim()) {
      const v = Number(d.volume);
      if (!Number.isFinite(v) || v < 1 || v > 100) return translate(locale, "rules.validation.volume_range");
    }
    return null;
  }
  if (d.type === "device") {
    if (!d.device_id) return translate(locale, "rules.validation.device_required");
    if (d.extrasJson.trim()) {
      try {
        JSON.parse(d.extrasJson);
      } catch {
        return translate(locale, "rules.validation.extras_json");
      }
    }
    return null;
  }
  return null;
}

// Available vars an action card at index `i` may reference. Used to
// drive the "Insert var" dropdown. Pulled from prior vlm_call outputs.
export function availableVarsBefore(
  drafts: ActionDraft[],
  index: number,
): { name: string; keys: string[] }[] {
  const out: { name: string; keys: string[] }[] = [];
  for (let i = 0; i < index; i++) {
    const d = drafts[i];
    if (d.type === "locate" && d.output) {
      out.push({ name: d.output, keys: ["found", "count", "label", "corroborated", "boxes"] });
      continue;
    }
    if (d.type !== "vlm_call" || !d.output) continue;
    const keys: string[] = [];
    if (d.useSchema && d.schemaText.trim()) {
      try {
        const schema = JSON.parse(d.schemaText);
        const props = schema?.properties;
        if (props && typeof props === "object") {
          for (const k of Object.keys(props)) keys.push(k);
        }
      } catch {
        /* ignore */
      }
    }
    out.push({ name: d.output, keys });
  }
  return out;
}

/** Action types that put something in front of a person or another system. */
const DELIVERY_ACTIONS = ["notify", "email", "telegram", "webhook", "api_call", "broadcast"] as const;
export type DeliveryChannel = (typeof DELIVERY_ACTIONS)[number];

/**
 * Where a rule's alert goes, in the order its actions run, without repeats.
 * AI steps (verify, VLM) are not delivery and are left out. Empty means the
 * rule does not notify anyone, which is worth saying on the card.
 */
export function ruleDeliveryChannels(rule: { actions: Record<string, unknown> | Record<string, unknown>[] }): DeliveryChannel[] {
  const list = Array.isArray(rule.actions) ? rule.actions : rule.actions ? [rule.actions] : [];
  const seen: DeliveryChannel[] = [];
  for (const action of list) {
    const type = (action as { type?: unknown })?.type;
    if (typeof type === "string" && (DELIVERY_ACTIONS as readonly string[]).includes(type) && !seen.includes(type as DeliveryChannel)) {
      seen.push(type as DeliveryChannel);
    }
  }
  return seen;
}

export function buildRuleSummary(rule: Rule, cameras: Camera[]): string {
  const cond = rule.conditions || {};
  const camIds = (cond.camera_ids as string[]) || (cond.camera_id ? [cond.camera_id as string] : []);
  return composeSummary(
    describeTrigger(rule.trigger_pattern),
    resolveCameraNames(camIds, cameras),
    describeSchedule(
      cond.days as string[] | undefined,
      cond.time_after as string | undefined,
      cond.time_before as string | undefined,
    ),
    describeActions(rule.actions, rule.name),
    rule.cooldown_seconds,
  );
}

// ── Temporal sequence rules (docs/sequence-rules-design.md) ──
// A sequence rule carries a `sequence` block in trigger_pattern: the base
// trigger is step 0, and these are the ordered "and then" steps. v1 step checks
// support the two highest-value kinds inline — an object detection or a
// FindAnything (locate). on_complete reuses the rule's main action chain;
// on_timeout is the absence alert that fires when a step never happens in time.

export type SeqCheckKind =
  | "object" | "locate" | "verify" | "motion" | "face" | "audio" | "known_face"
  | "zone" | "loiter";

// Step kinds that don't need a label/prompt/question text field.
export const SEQ_KINDS_NO_LABEL: SeqCheckKind[] = ["motion", "face", "known_face", "loiter"];

export interface SeqStepDraft {
  kind: SeqCheckKind;
  label: string; // object label OR locate prompt
  withinSeconds: string;
  confirmFrames: string; // require N agreeing frames within the window (>1 cuts noise)
  negate: boolean; // match on ABSENCE (with ordering = a transition)
  minConfidence: string; // verify only: pass threshold (0-1)
  providerId: string; // verify only: "" = camera's default VLM, else a specific provider
  personId: string; // known_face only: "" = anyone known, else a specific person
  zoneName: string; // zone/loiter only: the named area
  dwellSeconds: string; // loiter only: dwell time before it counts
  preGateLabel: string; // locate only: object that must be present before grounding
  requireCorroboration: boolean; // locate only
}

export const SEQ_CORRELATE_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: "camera", label: "Same camera", hint: "Steps must happen on the camera that started the sequence." },
  { value: "person", label: "Same person", hint: "Bind to a recognized face across cameras. Needs face recognition." },
  { value: "journey", label: "Same body (cross-camera)", hint: "Follow one body across cameras via re-id. Approximate." },
  { value: "incident", label: "Same incident", hint: "Bind to the active incident the trigger belongs to." },
  { value: "none", label: "Anywhere", hint: "Any later observation in the window counts, regardless of subject." },
];

export function defaultSeqStep(kind: SeqCheckKind = "object"): SeqStepDraft {
  return {
    kind, label: "", withinSeconds: "120", confirmFrames: "1", negate: false,
    minConfidence: "0.6", providerId: "", personId: "", zoneName: "", dwellSeconds: "30",
    preGateLabel: "", requireCorroboration: false,
  };
}

export function seqStepToDict(s: SeqStepDraft): Record<string, unknown> {
  const within = parseInt(s.withinSeconds) || 60;
  const step: Record<string, unknown> = { within_seconds: within };
  const confirm = parseInt(s.confirmFrames) || 1;
  if (confirm > 1) step.confirm_frames = confirm;
  if (s.negate) step.negate = true;
  switch (s.kind) {
    case "locate":
      step.check = { type: "locate", prompt: s.label.trim(), require_corroboration: s.requireCorroboration };
      if (s.preGateLabel.trim()) step.pre_gate = { type: "object_detected", label: s.preGateLabel.trim() };
      break;
    case "verify": {
      const mc = parseFloat(s.minConfidence);
      step.check = {
        type: "verify", question: s.label.trim(),
        ...(Number.isFinite(mc) ? { min_confidence: mc } : {}),
        ...(s.providerId.trim() ? { provider_id: s.providerId.trim() } : {}),
      };
      break;
    }
    case "motion":
      step.check = { type: "motion" };
      break;
    case "face":
      step.check = { type: "face_detected" };
      break;
    case "audio":
      step.check = { type: "audio_event", label: s.label.trim() };
      break;
    case "known_face":
      step.check = {
        type: "face_recognized",
        ...(s.personId.trim() ? { person_id: s.personId.trim() } : {}),
      };
      break;
    case "zone":
      step.check = {
        type: "object_detected",
        zones: s.zoneName.trim() ? [s.zoneName.trim()] : [],
        ...(s.label.trim() ? { label: s.label.trim() } : {}),
      };
      break;
    case "loiter":
      step.check = {
        type: "loitering",
        zone_name: s.zoneName.trim(),
        threshold_seconds: parseInt(s.dwellSeconds) || 30,
      };
      break;
    default:
      step.check = { type: "object_detected", label: s.label.trim() };
  }
  return step;
}

export function seqStepFromDict(raw: Record<string, unknown>): SeqStepDraft {
  const check = (raw.check as Record<string, unknown>) || {};
  const within = raw.within_seconds != null ? String(raw.within_seconds) : "120";
  const confirm = raw.confirm_frames != null ? String(raw.confirm_frames) : "1";
  const base = {
    withinSeconds: within, confirmFrames: confirm, negate: raw.negate === true,
    minConfidence: "0.6", providerId: "", personId: "", zoneName: "", dwellSeconds: "30",
    preGateLabel: "", requireCorroboration: false,
  };
  switch (check.type) {
    case "locate": {
      const pre = (raw.pre_gate as Record<string, unknown>) || {};
      return {
        ...base, kind: "locate", label: (check.prompt as string) || "",
        preGateLabel: (pre.label as string) || "",
        requireCorroboration: check.require_corroboration === true,
      };
    }
    case "verify":
      return {
        ...base, kind: "verify", label: (check.question as string) || "",
        minConfidence: check.min_confidence != null ? String(check.min_confidence) : "0.6",
        providerId: (check.provider_id as string) || "",
      };
    case "motion":
      return { ...base, kind: "motion", label: "" };
    case "face_detected":
      return { ...base, kind: "face", label: "" };
    case "audio_event":
      return { ...base, kind: "audio", label: (check.label as string) || "" };
    case "face_recognized":
      return { ...base, kind: "known_face", label: "", personId: (check.person_id as string) || "" };
    case "loitering":
      return {
        ...base, kind: "loiter", label: "",
        zoneName: (check.zone_name as string) || "",
        dwellSeconds: check.threshold_seconds != null ? String(check.threshold_seconds) : "30",
      };
    case "object_detected": {
      const zones = (check.zones as string[]) || [];
      if (zones.length > 0) {
        return { ...base, kind: "zone", label: (check.label as string) || "", zoneName: zones[0] || "" };
      }
      return { ...base, kind: "object", label: (check.label as string) || "" };
    }
    default:
      return { ...base, kind: "object", label: (check.label as string) || "" };
  }
}

export function describeSeqStep(s: SeqStepDraft): string {
  const within = parseInt(s.withinSeconds) || 60;
  const not = s.negate;
  switch (s.kind) {
    case "locate": {
      const pre = s.preGateLabel.trim() ? ` (when ${s.preGateLabel.trim()} present)` : "";
      return `${not ? "do NOT find" : "find"} "${s.label.trim() || "…"}"${pre} within ${within}s`;
    }
    case "verify":
      return `${not ? "AI says no to" : "AI confirms"} "${s.label.trim() || "…"}" within ${within}s`;
    case "motion":
      return `${not ? "no motion" : "motion"} within ${within}s`;
    case "face":
      return `${not ? "no face" : "a face"} within ${within}s`;
    case "audio":
      return `${not ? "no " : ""}${s.label.trim() || "sound"} within ${within}s`;
    case "known_face":
      return `${s.personId ? "that person" : "a known face"} ${not ? "does NOT appear" : "appears"} within ${within}s`;
    case "zone":
      return `${not ? "no " : ""}${s.label.trim() || "anything"} in ${s.zoneName || "an area"} within ${within}s`;
    case "loiter":
      return `${not ? "nobody loiters" : "loiters"} in ${s.zoneName || "an area"} for ${parseInt(s.dwellSeconds) || 30}s`;
    default: {
      const obj = s.label.trim() || "object";
      return not ? `no ${obj} within ${within}s` : `${obj} appears within ${within}s`;
    }
  }
}

export function validateSeqStep(s: SeqStepDraft): string | null {
  const noLabel = SEQ_KINDS_NO_LABEL.includes(s.kind);
  // "zone" shows an optional object label, so it doesn't require one.
  if (!noLabel && s.kind !== "zone" && !s.label.trim()) {
    return s.kind === "locate" ? "Describe what to find"
      : s.kind === "verify" ? "Ask a yes/no question"
      : s.kind === "audio" ? "Enter a sound label (e.g. baby_cry)"
      : "Object label is required";
  }
  if ((parseInt(s.withinSeconds) || 0) <= 0) return "Time window must be greater than 0";
  if (s.kind === "verify") {
    const mc = parseFloat(s.minConfidence);
    if (!Number.isFinite(mc) || mc < 0 || mc > 1) return "Confidence must be between 0 and 1";
  }
  if ((s.kind === "zone" || s.kind === "loiter") && !s.zoneName.trim()) return "Pick a named area";
  if (s.kind === "loiter" && (parseInt(s.dwellSeconds) || 0) <= 0) return "Dwell time must be greater than 0";
  return null;
}
