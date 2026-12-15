"""Frigate config.yml importer: pure parser behaviour."""

import pytest

from services.api.frigate_import import FrigateImportError, parse_frigate_config

SAMPLE = """
mqtt:
  host: 192.168.1.5
detectors:
  coral:
    type: edgetpu
go2rtc:
  streams:
    driveway: ffmpeg:rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.20:554/h264#video=copy
    garage:
      - exec:ffmpeg -i foo -f rtsp {output}
cameras:
  front_door:
    ffmpeg:
      inputs:
        - path: rtsp://admin:p%40ss@192.168.1.10:554/sub
          roles: [detect]
        - path: rtsp://admin:p%40ss@192.168.1.10:554/main
          roles: [record]
    objects:
      track: [person, dog]
    record:
      enabled: true
      retain:
        days: 14
    zones:
      porch: {coordinates: "0,0,1,1"}
    motion:
      mask: "0,0,10,10"
  driveway:
    ffmpeg:
      inputs:
        - path: rtsp://127.0.0.1:8554/driveway
          roles: [detect, record]
  garage:
    ffmpeg:
      inputs:
        - path: rtsp://127.0.0.1:8554/garage
  off_cam:
    enabled: false
    record:
      enabled: false
    ffmpeg:
      inputs:
        - path: http://192.168.1.30/stream.m3u8
  broken:
    ffmpeg: {}
"""


def _by_key(result):
    return {c["key"]: c for c in result["cameras"]}


def test_front_door_prefers_detect_stream_and_splits_credentials():
    cams = _by_key(parse_frigate_config(SAMPLE))
    fd = cams["front_door"]
    assert fd["ok"]
    p = fd["payload"]
    assert p["name"] == "Front Door"
    assert p["stream_url"] == "rtsp://192.168.1.10:554/sub"
    assert p["username"] == "admin" and p["password"] == "p@ss"
    assert "@" not in p["stream_url"]
    assert p["detect_classes"] == ["person", "dog"]
    assert p["retention_days"] == 14
    assert any("separate streams" in n for n in fd["notes"])
    assert any("zone" in n for n in fd["not_imported"])
    assert any("mask" in n.lower() for n in fd["not_imported"])


def test_go2rtc_alias_resolves_and_reports_missing_secret():
    result = parse_frigate_config(SAMPLE)
    dw = _by_key(result)["driveway"]
    assert dw["missing_secrets"] == ["FRIGATE_RTSP_PASSWORD"]
    assert result["missing_secrets"] == ["FRIGATE_RTSP_PASSWORD"]
    assert dw["payload"]["stream_url"].startswith("rtsp://")
    assert "192.168.1.20" in dw["payload"]["stream_url"]
    assert "#video=copy" not in dw["payload"]["stream_url"]


def test_secret_substitution_fills_password():
    result = parse_frigate_config(SAMPLE, {"FRIGATE_RTSP_PASSWORD": "s3cret"})
    dw = _by_key(result)["driveway"]
    assert dw["missing_secrets"] == []
    assert dw["payload"]["password"] == "s3cret"
    assert dw["payload"]["username"] == "admin"
    assert result["missing_secrets"] == []


def test_unsupported_go2rtc_source_is_reported_not_raised():
    gar = _by_key(parse_frigate_config(SAMPLE))["garage"]
    assert gar["ok"] is False
    assert gar["payload"] is None
    assert "exec" in gar["problem"]


def test_disabled_camera_and_hls_type_and_recording_off():
    oc = _by_key(parse_frigate_config(SAMPLE))["off_cam"]
    p = oc["payload"]
    assert p["enabled"] is False
    assert p["stream_type"] == "hls"
    assert p["recording_enabled"] is False and p["recording_mode"] == "off"


def test_camera_without_stream_is_a_problem_not_a_crash():
    br = _by_key(parse_frigate_config(SAMPLE))["broken"]
    assert br["ok"] is False and "No stream" in br["problem"]


def test_importable_count_excludes_missing_secrets_and_problems():
    result = parse_frigate_config(SAMPLE)
    # front_door + off_cam only: driveway needs a secret, garage/broken fail.
    assert result["importable"] == 2
    assert result["global_notes"]


@pytest.mark.parametrize("text", ["", "   ", "- a\n- b", "cameras: {}", "foo: bar", "a: [unclosed"])
def test_bad_input_raises_friendly_error(text):
    with pytest.raises(FrigateImportError):
        parse_frigate_config(text)


def test_oversized_config_rejected():
    with pytest.raises(FrigateImportError):
        parse_frigate_config("cameras:\n" + "#" * (600 * 1024))


def test_every_importable_payload_is_a_valid_camera_create():
    """The importer must only emit fields the camera API accepts."""
    from shared.schemas import CameraCreate

    result = parse_frigate_config(SAMPLE, {"FRIGATE_RTSP_PASSWORD": "x"})
    ok = [c for c in result["cameras"] if c["ok"]]
    assert len(ok) == 3
    for cam in ok:
        CameraCreate(**cam["payload"])
