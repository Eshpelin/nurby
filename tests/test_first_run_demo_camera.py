"""Regressions from the fresh-install audit (Docker, no AI provider).

1. The demo camera is an https "file" source. It must be paced to its FPS
   (it used to decode flat out, ~13 cores for one camera) and the ingestion
   and perception containers must tell OpenCV's bundled ffmpeg where the CA
   bundle is (it failed every https source with "certificate verify failed").
2. /api/system/health must report enabled cameras the worker cannot open, so
   the dashboard does not claim "All systems live" while nothing records.
3. The CLIP embedding used for plateless-vehicle re-id must never block the
   detection pipeline while the model loads or downloads.
"""

from __future__ import annotations

import asyncio
import pathlib
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import yaml

from services.ingestion.stream import paces_to_declared_fps

ROOT = pathlib.Path(__file__).resolve().parent.parent


def test_every_file_camera_is_paced_including_remote_clips():
    assert paces_to_declared_fps("file") is True


def test_live_network_streams_are_not_paced():
    for kind in ("rtsp", "hls", "http_mjpeg", "http_snapshot", "webcam", "usb"):
        assert paces_to_declared_fps(kind) is False


def test_compose_points_opencv_ffmpeg_at_the_ca_bundle():
    compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    for name in ("ingestion", "perception"):
        env = compose["services"][name]["environment"]
        assert env["SSL_CERT_FILE"] == "/etc/ssl/certs/ca-certificates.crt", name


def test_dockerfiles_set_ssl_cert_file():
    for name in ("ingestion", "perception"):
        text = (ROOT / "services" / name / "Dockerfile").read_text(encoding="utf-8")
        assert "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt" in text, name


def _health(monkeypatch, rows):
    from services.api.routes import system

    monkeypatch.setattr(system.heartbeat, "is_alive", AsyncMock(return_value=True))
    from shared import component_health

    monkeypatch.setattr(component_health, "get", AsyncMock(return_value=None))
    monkeypatch.setattr(system, "_read_nvidia_smi", lambda: None)
    result = MagicMock()
    result.all.return_value = rows
    db = AsyncMock()
    db.execute.return_value = result
    return asyncio.run(system.get_health(_current_user=None, db=db))


def _cam(name, status, enabled=True, stream_type="rtsp", url="rtsp://h/s"):
    return SimpleNamespace(
        name=name, status=status, enabled=enabled, stream_type=stream_type, stream_url=url
    )


def test_health_lists_enabled_cameras_that_cannot_be_opened(monkeypatch):
    out = _health(monkeypatch, [_cam("Porch", "offline"), _cam("Yard", "recording")])
    assert out["cameras_offline"] == [{"name": "Porch"}]
    assert out["cameras_enabled"] == 2


def test_health_ignores_disabled_and_healthy_cameras(monkeypatch):
    out = _health(
        monkeypatch,
        [_cam("Old", "offline", enabled=False), _cam("Yard", "live")],
    )
    assert out["cameras_offline"] == []
    assert out["cameras_enabled"] == 1


def test_clip_embedding_never_waits_for_the_model_to_load(monkeypatch):
    from services.perception import vlm_gate

    gate = vlm_gate.CLIPGate()
    started = []
    monkeypatch.setattr(gate, "start_background_load", lambda: started.append(1))
    # _load would block (download); it must not be reached from embed_image.
    monkeypatch.setattr(gate, "_load", lambda: (_ for _ in ()).throw(AssertionError("blocked")))
    out = asyncio.run(gate.embed_image(object()))
    assert out is None
    assert started == [1]
