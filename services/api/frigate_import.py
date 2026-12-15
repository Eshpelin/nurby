"""Import cameras from a Frigate ``config.yml``.

Frigate users are the people most likely to want Nurby's people, journeys,
natural-language search and rules, and the biggest barrier is re-typing every
camera. This module turns a pasted Frigate config into Nurby camera payloads.

The parser is pure (no database, no network) so it is cheap to test. It never
raises for a camera it cannot translate; it reports that camera with a reason
so the person can see exactly what came across and what did not.

What is translated: camera name, the best stream (preferring the ``detect``
input, resolving go2rtc restream aliases), embedded credentials (split out so
they are sealed at rest rather than left in the URL), enabled state, tracked
object classes, whether recording is on, and retention days.

What is deliberately reported rather than translated: zones, motion masks and
separate recording streams. Nurby models these differently, and guessing
would silently change alert behaviour.
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import unquote, urlsplit, urlunsplit

import yaml

MAX_CONFIG_BYTES = 512 * 1024

# Frigate substitutes ``{FRIGATE_*}`` from the container environment. We cannot
# see that environment, so unresolved names are surfaced for the user to fill.
_ENV_RE = re.compile(r"\{(FRIGATE_[A-Za-z0-9_]+)\}")

_LOCAL_RESTREAM_HOSTS = {"127.0.0.1", "localhost", "go2rtc", "::1"}
_RESTREAM_PORTS = {8554, 8555}

# go2rtc source prefixes we cannot reach as a plain network stream.
_UNSUPPORTED_SOURCE_PREFIXES = (
    "exec:", "echo:", "expr:", "homekit:", "tapo:", "kasa:", "nest:",
    "ring:", "tuya:", "onvif:", "isapi:", "v4l2:", "alsa:", "bubble:",
)


class FrigateImportError(ValueError):
    """The pasted text is not a usable Frigate config."""


def _display_name(key: str) -> str:
    """``front_door`` -> ``Front Door``."""
    words = [w for w in re.split(r"[_\-\s]+", key) if w]
    return " ".join(w[:1].upper() + w[1:] for w in words) or key


def _substitute(value: str, secrets: dict[str, str], missing: set[str]) -> str:
    def repl(m: re.Match) -> str:
        name = m.group(1)
        if name in secrets and secrets[name] != "":
            return secrets[name]
        missing.add(name)
        return m.group(0)

    return _ENV_RE.sub(repl, value)


def _split_credentials(url: str) -> tuple[str, str | None, str | None]:
    """Move ``user:pass@`` out of the URL into separate fields."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return url, None, None
    if parts.username is None and parts.password is None:
        return url, None, None
    host = parts.hostname or ""
    if ":" in host:  # IPv6 literal
        host = f"[{host}]"
    netloc = f"{host}:{parts.port}" if parts.port else host
    clean = urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    user = unquote(parts.username) if parts.username else None
    pwd = unquote(parts.password) if parts.password else None
    return clean, user, pwd


def _stream_type_for(url: str) -> str | None:
    scheme = urlsplit(url).scheme.lower()
    if scheme in ("rtsp", "rtsps"):
        return "rtsp"
    if scheme in ("http", "https"):
        return "hls" if ".m3u8" in urlsplit(url).path.lower() else "http_mjpeg"
    return None


def _resolve_go2rtc(path: str, streams: dict[str, Any]) -> tuple[str | None, str | None]:
    """Resolve a Frigate input that points at the bundled go2rtc restream.

    Returns ``(source_url, problem)``. Frigate configs commonly register the
    real camera URL under ``go2rtc.streams`` and point the camera at
    ``rtsp://127.0.0.1:8554/<name>``. Nurby should talk to the real camera.
    """
    try:
        parts = urlsplit(path)
    except ValueError:
        return None, None
    if (parts.hostname or "").lower() not in _LOCAL_RESTREAM_HOSTS:
        return None, None
    if parts.port not in _RESTREAM_PORTS:
        return None, None
    name = parts.path.strip("/").split("/")[0]
    source = streams.get(name)
    if source is None:
        return None, f"The go2rtc stream '{name}' is not defined in this config."
    if isinstance(source, list):
        source = next((s for s in source if isinstance(s, str)), None)
    if not isinstance(source, str):
        return None, f"The go2rtc stream '{name}' has no usable source."
    src = source.strip()
    if src.lower().startswith("ffmpeg:"):
        src = src[len("ffmpeg:"):]
    src = src.split("#", 1)[0]  # drop go2rtc transcode options
    if src.lower().startswith(_UNSUPPORTED_SOURCE_PREFIXES):
        return None, (
            f"The go2rtc stream '{name}' uses a source type "
            f"({src.split(':', 1)[0]}) that Nurby cannot pull as an RTSP or HTTP stream."
        )
    return src, None


def _as_dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _pick_input(inputs: list) -> tuple[dict | None, bool]:
    """Prefer the ``detect`` input. Returns (input, other_streams_exist)."""
    usable = [i for i in inputs if isinstance(i, dict) and isinstance(i.get("path"), str)]
    if not usable:
        return None, False
    for item in usable:
        roles = item.get("roles") or []
        if isinstance(roles, list) and "detect" in roles:
            return item, len(usable) > 1
    return usable[0], len(usable) > 1


def _retention_days(record: dict) -> int | None:
    candidates: list[Any] = [
        _as_dict(record.get("continuous")).get("days"),
        _as_dict(record.get("motion")).get("days"),
        _as_dict(record.get("retain")).get("days"),
        _as_dict(_as_dict(record.get("alerts")).get("retain")).get("days"),
    ]
    days = [float(c) for c in candidates if isinstance(c, (int, float)) and c > 0]
    if not days:
        return None
    return max(1, min(3650, int(round(max(days)))))


def _convert_camera(
    key: str,
    cam: dict,
    streams: dict[str, Any],
    secrets: dict[str, str],
) -> dict:
    notes: list[str] = []
    not_imported: list[str] = []
    missing: set[str] = set()
    problem: str | None = None
    payload: dict[str, Any] = {"name": _display_name(key)}

    ffmpeg = _as_dict(cam.get("ffmpeg"))
    inputs = ffmpeg.get("inputs") if isinstance(ffmpeg.get("inputs"), list) else []
    chosen, multiple = _pick_input(inputs)

    stream_url: str | None = None
    if chosen is None:
        problem = "No stream URL was found for this camera."
    else:
        raw = _substitute(chosen["path"].strip(), secrets, missing)
        resolved, restream_problem = _resolve_go2rtc(raw, streams)
        if restream_problem:
            problem = restream_problem
        elif resolved is not None:
            resolved = _substitute(resolved, secrets, missing)
            notes.append("Resolved the go2rtc restream to the camera's own address.")
            stream_url = resolved
        else:
            stream_url = raw
        if multiple:
            notes.append(
                "Frigate used separate streams for detection and recording. "
                "Nurby uses one stream per camera, so the detect stream was imported."
            )

    if stream_url and problem is None:
        stream_type = _stream_type_for(stream_url)
        if stream_type is None:
            problem = f"Unsupported stream address '{stream_url.split(':', 1)[0]}:'. Nurby supports RTSP, HTTP and HLS cameras."
        else:
            clean, user, pwd = _split_credentials(stream_url)
            payload["stream_url"] = clean
            payload["stream_type"] = stream_type
            if user:
                payload["username"] = user
            if pwd:
                payload["password"] = pwd

    # Enabled state.
    if cam.get("enabled") is False:
        payload["enabled"] = False
        notes.append("This camera is disabled in Frigate, so it is imported disabled.")

    # Tracked objects -> detect classes. Frigate's implicit default is person
    # only; we only override Nurby's global default when the user listed some.
    track = _as_dict(cam.get("objects")).get("track")
    if isinstance(track, list) and track and all(isinstance(t, str) for t in track):
        payload["detect_classes"] = [t.strip() for t in track if t.strip()]

    if _as_dict(cam.get("detect")).get("enabled") is False:
        payload["detect_objects"] = False
        notes.append("Object detection was off in Frigate and is off here.")

    # Recording.
    record = _as_dict(cam.get("record"))
    if record.get("enabled") is False:
        payload["recording_enabled"] = False
        payload["recording_mode"] = "off"
    elif record:
        payload["recording_enabled"] = True
    days = _retention_days(record)
    if days is not None:
        payload["retention_mode"] = "time"
        payload["retention_days"] = days

    # Things we do not translate, reported so nothing is silently dropped.
    zones = _as_dict(cam.get("zones"))
    if zones:
        names = ", ".join(sorted(str(z) for z in zones))
        not_imported.append(f"{len(zones)} zone{'s' if len(zones) != 1 else ''} ({names}). Draw them again in a rule's zone editor.")
    motion = _as_dict(cam.get("motion"))
    if motion.get("mask"):
        not_imported.append("Motion mask. Add a privacy or motion zone on the camera page.")
    if _as_dict(cam.get("review")):
        not_imported.append("Review alert and detection settings. Nurby groups incidents on its own.")
    if _as_dict(cam.get("onvif")).get("host"):
        notes.append("ONVIF PTZ settings were not copied. Nurby detects PTZ from the camera.")

    return {
        "key": key,
        "name": payload["name"],
        "ok": problem is None,
        "problem": problem,
        "missing_secrets": sorted(missing),
        "notes": notes,
        "not_imported": not_imported,
        "payload": payload if problem is None else None,
    }


def parse_frigate_config(text: str, secrets: dict[str, str] | None = None) -> dict:
    """Parse a Frigate ``config.yml`` into per-camera Nurby payloads."""
    if not isinstance(text, str) or not text.strip():
        raise FrigateImportError("Paste your Frigate config.yml to get started.")
    if len(text.encode("utf-8")) > MAX_CONFIG_BYTES:
        raise FrigateImportError("That config is too large to be a Frigate config.yml.")
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        where = f" near line {mark.line + 1}" if mark is not None else ""
        raise FrigateImportError(f"That does not parse as YAML{where}. Check the paste is complete.") from exc
    if not isinstance(data, dict):
        raise FrigateImportError("That does not look like a Frigate config. Expected a top-level 'cameras:' section.")
    cameras = data.get("cameras")
    if not isinstance(cameras, dict) or not cameras:
        raise FrigateImportError("No cameras found. A Frigate config has a top-level 'cameras:' section.")

    secrets = {k: v for k, v in (secrets or {}).items() if isinstance(k, str) and isinstance(v, str)}
    go2rtc = _as_dict(data.get("go2rtc"))
    streams = _as_dict(go2rtc.get("streams"))

    out = [
        _convert_camera(str(key), _as_dict(cam), streams, secrets)
        for key, cam in cameras.items()
    ]
    missing = sorted({m for c in out for m in c["missing_secrets"]})

    global_notes: list[str] = []
    if _as_dict(data.get("mqtt")).get("host"):
        global_notes.append("MQTT is set up in Frigate. Nurby has its own MQTT and Home Assistant integration under Settings.")
    if data.get("detectors"):
        global_notes.append("Detector hardware (Coral, TensorRT, OpenVINO) is configured separately in Nurby's detection settings.")

    return {
        "cameras": out,
        "missing_secrets": missing,
        "global_notes": global_notes,
        "importable": sum(1 for c in out if c["ok"] and not c["missing_secrets"]),
    }


__all__ = ["FrigateImportError", "parse_frigate_config", "MAX_CONFIG_BYTES"]
