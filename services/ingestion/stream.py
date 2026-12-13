"""
Stream worker. Connects to camera feeds (RTSP, HTTP MJPEG, HLS, USB,
HTTP snapshot polling, local files), decodes frames, runs motion
detection, writes recording segments to disk, and publishes motion
keyframes to Redis for the perception pipeline.
"""

import asyncio
import logging
import os
import shutil
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlparse, urlunparse

import cv2
import numpy as np
from sqlalchemy import select, update

from services.agent.budget import estimate_cost
from services.ingestion.video_writer import create_segment_writer
from services.perception.usage import (
    check_perception_budget,
    estimate_vlm_usage,
    record_vlm_usage,
)
from shared.config import settings
from shared.database import async_session
from shared.models import Camera, CameraStatusLog, Event, Provider, Recording
from shared.netpolicy import stream_target_rejection
from shared.paths import safe_getsize
from shared.redis_keys import motion_stream_key

logger = logging.getLogger("nurby.ingestion.stream")

SEGMENT_DURATION = 300  # 5-minute recording segments
MOTION_FRAME_INTERVAL = 5  # Check motion every N frames
RECONNECT_DELAY = 5  # Seconds before the first reconnection attempt
RECONNECT_MAX_DELAY = 300  # Backoff cap. an unreachable camera retries every 5 min, not every 5 s
# Repeated failures trip a lockout cooldown: a long window of TOTAL quiet.
# Some cameras (e.g. TP-Link Tapo) block RTSP after a burst of failed
# connects and RE-ARM that block on every further attempt, so only sustained
# silence lets it clear. Escalating the normal backoff is not enough; the
# camera must be left fully alone.
FAILURE_THRESHOLD = 4  # consecutive failed connect cycles before a lockout cooldown
LOCKOUT_COOLDOWN = 600  # seconds of quiet once a camera looks locked/unreachable
# Hybrid retry policy: an "unreachable" camera (network/power) retries forever
# at the cooldown cadence, but a "stream error" (reachable host, stream still
# fails, i.e. bad credentials/URL) will not self-heal, so auto-retry pauses
# after this many stream-error cooldowns and waits for the operator.
STREAM_ERROR_GIVE_UP = 3
CAMERA_RETRY_KEY_PREFIX = "nurby:camera_retry:"  # per-camera next-retry hint for the UI
MOTION_THRESHOLD = 0.01  # Minimum motion score to trigger event
MOTION_COOLDOWN = 3.0  # Seconds between motion keyframe publishes
# Content-health sampling (#212). Frozen/obscured detection runs on a coarse
# cadence off already-decoded frames, so it adds no decode pass. One sample a
# second is plenty for a minutes-scale freeze/obscuration window.
CONTENT_HEALTH_SAMPLE_SECONDS = 1.0
CONTENT_HEALTH_SETTING_TTL = 60.0  # re-read the enable flag at most this often
CONTENT_HEALTH_VLM_INTERVAL = 3600.0  # one scene comparison per camera/hour


def _frame_features(frame: "np.ndarray") -> tuple[int, float]:
    """Cheap perceptual features for content-health (#212).

    Returns ``(ahash, variance)``:

    * ``ahash`` - a 64-bit average-hash of an 8x8 grayscale downsample. Two
      genuinely different live frames practically never share it, so an
      identical run means a frozen decoder, not a quiet scene.
    * ``variance`` - grayscale variance of a 32x32 downsample. A covered or
      wall-facing lens is near-uniform, so this collapses toward zero.
    """
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (8, 8), interpolation=cv2.INTER_AREA)
    avg = small.mean()
    bits = (small >= avg).flatten()
    ahash = 0
    for b in bits:
        ahash = (ahash << 1) | int(b)
    var_src = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA)
    variance = float(np.var(var_src))
    return ahash, variance


def _cost_only_budget_fallback_allowed(provider, budget) -> bool:
    """Permit local fallback only when a hosted cost cap caused the block."""
    reason = getattr(budget, "reason", "") or ""
    return (
        getattr(provider, "kind", None) != "ollama"
        and not getattr(budget, "allowed", True)
        and "cost budget" in reason
        and "token budget" not in reason
    )


# Post-capture (post-roll) is per-camera and configurable via
# Camera.recording_clip_post; on_motion/on_object hold the recording open that
# many seconds past the last trigger. See _should_record / _check_and_update_trigger.
REDIS_STREAM_KEY = motion_stream_key()  # Redis stream for motion keyframes
REDIS_STREAM_MAXLEN = 1000  # Max entries in stream
# Camera availability edges live in shared/ so the perception watcher can name
# the same stream without importing this (OpenCV-heavy) module, which its image
# does not even ship. Re-exported here for existing call sites.
from shared.redis_keys import (  # noqa: E402
    CAMERA_STATUS_STREAM_KEY,
    CAMERA_STATUS_STREAM_MAXLEN,
)


def classify_status_transition(status: str, previous: str | None) -> str | None:
    """Classify a camera status change as an availability edge.

    Returns "offline" when the camera just became unreachable (including a
    first-ever failed connect, so a dead camera alerts on stack startup),
    "online" when it recovered from offline, and None for edges the rule
    engine does not care about (live <-> recording, startup to live).
    """
    if status == "offline" and previous != "offline":
        return "offline"
    if status in ("live", "recording") and previous == "offline":
        return "online"
    return None

# Stream types
STREAM_TYPE_RTSP = "rtsp"
STREAM_TYPE_HTTP_MJPEG = "http_mjpeg"
STREAM_TYPE_HTTP_SNAPSHOT = "http_snapshot"
STREAM_TYPE_HLS = "hls"
STREAM_TYPE_USB = "usb"
STREAM_TYPE_WEBCAM = "webcam"  # browser publishes via WHIP, we pull RTSP
STREAM_TYPE_FILE = "file"


def build_auth_url(stream_url: str, username: str | None, password: str | None) -> str:
    """Inject username/password into RTSP or HTTP URL."""
    if not username:
        return stream_url
    parsed = urlparse(stream_url)
    # Percent-encode credentials before embedding in the netloc. Passwords
    # routinely contain @ : / # ? % which otherwise corrupt URL parsing
    # (ffmpeg/urlparse would split the netloc at the wrong character and
    # resolve the wrong host). safe="" encodes everything reserved; simple
    # alphanumeric credentials are unchanged.
    credentials = quote(username, safe="")
    if password:
        credentials = f"{credentials}:{quote(password, safe='')}"
    authed = parsed._replace(netloc=f"{credentials}@{parsed.hostname}" + (f":{parsed.port}" if parsed.port else ""))
    return urlunparse(authed)


def _encode_jpeg(frame) -> bytes | None:
    """JPEG-encode a BGR frame for the MQTT snapshot topic. Returns None
    when encoding fails."""
    try:
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else None
    except Exception:
        return None



def paces_to_declared_fps(stream_type: str) -> bool:
    """Whether frames from this source type must be paced to the clip's FPS.

    OpenCV reads a file as fast as the CPU allows. Every "file" camera is a
    finite clip (local path or remote http(s) URL), so it is paced to act like
    a live camera. Network streams are governed by the camera itself.
    """
    return stream_type == STREAM_TYPE_FILE


class StreamWorker:
    def __init__(
        self,
        camera_id: uuid.UUID,
        stream_url: str,
        recording_enabled: bool,
        recording_mode: str = "always",
        recording_trigger_objects: list[str] | None = None,
        recording_clip_pre: int = 5,
        recording_clip_post: int = 10,
        stream_type: str = "rtsp",
        username: str | None = None,
        password: str | None = None,
        auth_token: str | None = None,
        snapshot_interval: float = 2.0,
        webcam_device: str | None = None,
    ):
        self.camera_id = camera_id
        self.stream_url = stream_url
        self.stream_type = stream_type
        self.username = username
        self.password = password
        self.auth_token = auth_token
        self.snapshot_interval = snapshot_interval
        self.webcam_device = webcam_device
        self.recording_enabled = recording_enabled
        self.recording_mode = recording_mode
        self.recording_trigger_objects = recording_trigger_objects or []
        self.recording_clip_pre = recording_clip_pre
        self.recording_clip_post = recording_clip_post
        self._running = True
        self._prev_gray = None
        self._last_motion_publish = 0.0
        self._last_status: str | None = None
        # Content-health (#212) state: lazily created detector + cached enable
        # flag so the hot loop never awaits a settings read per frame.
        self._content_detector = None
        self._content_last_sample = 0.0
        self._content_enabled = False
        self._content_setting_checked = 0.0
        self._content_detect_freeze = True
        self._content_detect_obscure = True
        self._content_detect_scene_change = False
        self._content_detect_scene_baseline = False
        self._content_last_vlm_check = 0.0
        self._connected_this_cycle = False
        # Lockout-prevention state (see run()).
        self._consecutive_failures = 0
        self._stream_error_cooldowns = 0
        self._paused = False  # auto-retry paused, waiting for operator (hybrid policy)
        self._last_reason: str | None = None  # latest status reason, for the retry hint
        self._redis = None
        # Recordings root for THIS camera (its storage profile or the
        # global root), resolved in run() before any segment is written.
        self._recordings_root: str = settings.recordings_path
        # Smart recording state
        # Pre-capture (pre-roll) is kept on disk as rolling H.264 segments, not
        # as decoded frames in RAM: a full-resolution frame ring costs ~0.7 GB
        # per idle 1080p camera, which is untenable across a fleet. While idle
        # in a record-on-trigger mode we continuously write short temp segments
        # and keep only enough to cover recording_clip_pre seconds; when a
        # trigger fires those segments are promoted to real recordings so the
        # clip includes the lead-in (they render contiguously with the burst,
        # since the timeline already stitches consecutive segments).
        self._preroll_writer = None  # active idle segment writer (H264SegmentWriter | None)
        self._preroll_path: str | None = None  # temp path of the active idle segment
        self._preroll_start: datetime | None = None  # start time of the active idle segment
        self._preroll_done: list[tuple[str, datetime, datetime]] = []  # finalized (path, start, end), oldest first
        self._clip_recording = False  # currently recording a clip
        self._clip_end_time: datetime | None = None  # when to stop current clip
        self._motion_end_time: float = 0  # when motion/object recording should stop (monotonic)
        # Per-worker executor. Prevents zombie OpenCV threads from one
        # camera starving every other camera. If a prior _open_capture
        # attempt is still stuck in the C layer, the next attempt serially
        # waits here instead of racing and exhausting a shared pool.
        self._executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix=f"stream-{camera_id}"
        )

    def stop(self):
        self._running = False
        self._executor.shutdown(wait=False, cancel_futures=True)

    async def _get_redis(self):
        if self._redis is None:
            import redis.asyncio as aioredis
            self._redis = aioredis.from_url(settings.redis_url)
        return self._redis

    # Stream types whose URL is fetched server-side over HTTP(S) and is
    # therefore an SSRF lever (the response is decoded into "frames"). RTSP
    # / webcam / usb / file are not HTTP-fetched here so are not host-checked.
    _SSRF_CHECKED_TYPES = (
        STREAM_TYPE_HTTP_SNAPSHOT,
        STREAM_TYPE_HTTP_MJPEG,
        STREAM_TYPE_HLS,
    )

    async def _ssrf_rejected(self) -> bool:
        """True when this camera's URL points at a forbidden internal target.

        Loopback / link-local / cloud-metadata are always refused; RFC1918
        private ranges only when ``camera_block_private_networks`` is on
        (LAN cameras are legitimate on a self-hosted box). Scheme is already
        validated upstream by shared.schemas.validate_stream_url (PR #34).
        """
        if self.stream_type not in self._SSRF_CHECKED_TYPES:
            return False
        try:
            reason = await stream_target_rejection(self.stream_url)
        except Exception:
            logger.exception("SSRF check failed for camera %s; refusing", self.camera_id)
            return True
        if reason:
            logger.error(
                "refusing camera %s stream URL (SSRF guard): %s",
                self.camera_id, reason,
            )
            await self._update_camera_status("offline", f"blocked: {reason}")
            return True
        return False

    async def run(self):
        """Main loop. Dispatches to correct handler by stream type.

        Reconnects with exponential backoff so an unreachable camera does not
        hammer the network (and pile up OpenCV threads) every 5 seconds
        forever. A successful connection resets the backoff.
        """
        # Storage location (issue #251): resolve this camera's recordings
        # root (its storage profile, else the global root) once per worker
        # run; a profile change restarts the worker with a fresh root.
        try:
            from shared.storage_paths import recordings_root_for

            self._recordings_root = await recordings_root_for(self.camera_id)
        except Exception:
            logger.debug("recordings root resolution failed", exc_info=True)
        delay = RECONNECT_DELAY
        while self._running:
            if self._paused:
                # Auto-retry paused after repeated stream errors (bad creds /
                # URL). Sit idle. The camera manager restarts this worker when
                # the camera is re-enabled or edited, which is the resume
                # signal, so we never hammer a camera that cannot connect.
                await asyncio.sleep(LOCKOUT_COOLDOWN)
                continue
            self._connected_this_cycle = False
            try:
                if await self._ssrf_rejected():
                    # Don't pull this camera at all. A short sleep avoids a
                    # busy loop while still re-checking (the operator may
                    # fix the URL or the host may re-resolve).
                    await asyncio.sleep(RECONNECT_MAX_DELAY)
                    continue
                if self.stream_type == STREAM_TYPE_HTTP_SNAPSHOT:
                    await self._process_snapshot_stream()
                else:
                    await self._process_stream()
            except Exception:
                logger.exception("Stream error for camera %s", self.camera_id)

            if not self._running:
                break

            if self._connected_this_cycle:
                self._consecutive_failures = 0
                self._stream_error_cooldowns = 0
                delay = RECONNECT_DELAY
                await self._clear_retry_hint()
            else:
                self._consecutive_failures += 1
                if self._consecutive_failures >= FAILURE_THRESHOLD:
                    # Looks stuck. Enter a long, fully-quiet cooldown so a
                    # device-side RTSP lockout can expire, and classify why
                    # for the UI and the hybrid retry policy.
                    classification, reason = await self._classify_failure()
                    if classification == "stream_error":
                        self._stream_error_cooldowns += 1
                        if self._stream_error_cooldowns >= STREAM_ERROR_GIVE_UP:
                            self._paused = True
                            await self._update_camera_status(
                                "offline",
                                "stream error (check credentials or URL). "
                                "auto-retry paused",
                            )
                            await self._clear_retry_hint()
                            continue
                    delay = LOCKOUT_COOLDOWN
                    await self._update_camera_status("offline", reason)

            if self._running:
                next_retry_at = time.time() + delay
                await self._publish_retry_hint(next_retry_at, delay)
                logger.info("Reconnecting to camera %s in %ds", self.camera_id, delay)
                await asyncio.sleep(delay)
                # Escalate the normal backoff only while below the lockout
                # threshold; a cooldown stays pinned at LOCKOUT_COOLDOWN.
                if (
                    not self._connected_this_cycle
                    and self._consecutive_failures < FAILURE_THRESHOLD
                ):
                    delay = min(delay * 2, RECONNECT_MAX_DELAY)

    def _camera_host_port(self) -> tuple[str | None, int]:
        try:
            parsed = urlparse(self.stream_url)
            default_port = 554 if parsed.scheme == "rtsp" else 80
            return parsed.hostname, (parsed.port or default_port)
        except Exception:
            return None, 0

    @staticmethod
    def _tcp_reachable(host: str, port: int, timeout: float = 4.0) -> bool:
        """Bare TCP connect. No RTSP request is sent, so this never counts as
        a failed auth that would re-arm a device lockout."""
        import socket

        try:
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            return False

    async def _classify_failure(self) -> tuple[str, str]:
        """Classify why the stream will not open, for the UI and the hybrid
        retry policy. A reachable host whose stream still fails means bad
        credentials / wrong path / codec ("stream_error"); an unreachable host
        means network or power ("unreachable")."""
        host, port = self._camera_host_port()
        if not host:
            return "stream_error", "invalid stream URL"
        try:
            loop = asyncio.get_event_loop()
            reachable = await loop.run_in_executor(
                self._executor, self._tcp_reachable, host, port
            )
        except Exception:
            logger.exception("TCP probe failed for camera %s", self.camera_id)
            return "unreachable", "camera unreachable"
        if reachable:
            return (
                "stream_error",
                "reachable but stream failed (check credentials or URL)",
            )
        return "unreachable", "camera unreachable"

    async def _publish_retry_hint(self, next_retry_at: float, delay: float) -> None:
        """Record when the next reconnect attempt will fire so the UI can show
        a live countdown. Expires just after the retry so a stale countdown
        never lingers. Best-effort. a Redis hiccup must not stall reconnects."""
        try:
            import json

            r = await self._get_redis()
            await r.set(
                f"{CAMERA_RETRY_KEY_PREFIX}{self.camera_id}",
                json.dumps({
                    "next_retry_at": next_retry_at,
                    "delay_seconds": delay,
                    "reason": self._last_reason,
                }),
                ex=int(delay) + 30,
            )
        except Exception:
            logger.debug(
                "Failed to publish retry hint for camera %s",
                self.camera_id, exc_info=True,
            )

    async def _clear_retry_hint(self) -> None:
        try:
            r = await self._get_redis()
            await r.delete(f"{CAMERA_RETRY_KEY_PREFIX}{self.camera_id}")
        except Exception:
            logger.debug(
                "Failed to clear retry hint for camera %s",
                self.camera_id, exc_info=True,
            )

    async def _process_stream(self):
        loop = asyncio.get_event_loop()

        try:
            cap = await asyncio.wait_for(
                loop.run_in_executor(self._executor, self._open_capture),
                timeout=30.0,  # prevent OpenCV from hanging indefinitely on bad URLs
            )
        except asyncio.TimeoutError:
            logger.error("Timed out connecting to camera %s (30s)", self.camera_id)
            await self._update_camera_status("offline", "connection timed out")
            return

        if cap is None:
            await self._update_camera_status("offline", "failed to open stream")
            return

        if self.recording_mode == "off":
            status = "live"
        elif self.recording_mode == "always":
            status = "recording"
        else:
            status = "live"  # on_motion, on_object, clip start as live
        await self._update_camera_status(status, "stream connected")

        # Read stream properties
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
        await self._update_camera_properties(width, height, fps)

        writer = None
        segment_start = None
        segment_path = None
        frame_count = 0
        # OpenCV reads local files as quickly as the CPU permits. That is
        # useful for batch processing but surprising for a camera fixture:
        # a two-minute sample would finish in seconds and repeatedly flap
        # offline. Pace local file sources at their declared FPS so they act
        # like deterministic CCTV inputs while network streams remain
        # governed by the source itself.
        # A "file" camera is a finite clip wherever it lives. Remote http(s)
        # clips (the built-in demo camera is one) used to be excluded, so they
        # decoded flat out: ~13 cores for one camera, and the clip "ended"
        # every ~40 s, flapping the camera offline in a reconnect loop.
        pace_local_file = paces_to_declared_fps(self.stream_type)
        file_started_at = time.monotonic()

        # Drop any pre-roll temp segments left behind by a prior crash so they
        # cannot leak (they live outside the DB-keyed retention sweep).
        self._clear_preroll_dir()

        try:
            while self._running:
                # Bound cap.read so a silently-dead RTSP stream cannot hang
                # the worker forever. 10 s is generous for any live camera.
                try:
                    ret, frame = await asyncio.wait_for(
                        loop.run_in_executor(self._executor, cap.read),
                        timeout=10.0,
                    )
                except asyncio.TimeoutError:
                    logger.warning(
                        "Frame read stalled for camera %s. forcing reconnect",
                        self.camera_id,
                    )
                    break
                if not ret:
                    logger.warning("Lost connection to camera %s", self.camera_id)
                    break

                frame_count += 1
                motion_score = None

                # HAR (Phase 2-4). No-op unless guardian_har_enabled; self-throttles to
                # har_cadence_fps and offloads pose to the executor. Fully isolated so it can
                # never affect the motion/recording path when off or on error.
                try:
                    from services.ingestion import har_hook

                    await har_hook.run_har(
                        self.camera_id, frame, loop, self._executor,
                        get_redis=self._get_redis,
                    )
                except Exception:
                    logger.debug("HAR hook error (ignored)", exc_info=True)

                # Motion detection on interval
                if frame_count % MOTION_FRAME_INTERVAL == 0:
                    motion_score = self._detect_motion(frame)
                    if motion_score > MOTION_THRESHOLD:
                        logger.debug(
                            "Motion detected on camera %s (score=%.4f)",
                            self.camera_id,
                            motion_score,
                        )
                        # Publish keyframe to Redis with cooldown
                        now = time.monotonic()
                        if now - self._last_motion_publish >= MOTION_COOLDOWN:
                            self._last_motion_publish = now
                            await self._publish_keyframe(frame, motion_score)

                    # MQTT periodic live frame (docs/integrations/mqtt.md).
                    # Rate-limited internally; no-op when disabled.
                    try:
                        from services.integrations.mqtt import publishers as mqtt_pub

                        await mqtt_pub.maybe_publish_frame(self.camera_id, frame, _encode_jpeg)
                    except Exception:
                        logger.debug("mqtt frame publish failed", exc_info=True)

                # Content-health (#212): frozen/obscured detection on a coarse
                # cadence off this already-decoded frame. Fully isolated so it
                # can never disturb the motion/recording path.
                try:
                    await self._run_content_health(frame)
                except Exception:
                    logger.debug("content-health check error (ignored)", exc_info=True)

                # Check for recording triggers from perception pipeline
                if self.recording_mode in ("on_object", "clip") and frame_count % MOTION_FRAME_INTERVAL == 0:
                    await self._check_and_update_trigger()

                # Recording (based on recording mode)
                should_record = self._should_record(motion_score)

                # At the start of a recording burst, promote the retained
                # pre-roll segments so the clip includes recording_clip_pre
                # seconds of lead-in (Frigate's pre_capture). Applies to every
                # record-on-trigger mode -- clip, on_motion, on_object. `always`
                # never fills the pre-roll, so it is unaffected. The promoted
                # segments end at ~now and the main burst segment starts at now
                # (below), so they render contiguously with no duplicated frame.
                if (
                    self.recording_mode in ("on_motion", "on_object", "clip")
                    and should_record
                    and writer is None
                ):
                    await self._promote_preroll(loop)

                # Handle clip end
                if self.recording_mode == "clip" and self._clip_recording:
                    if self._clip_end_time and datetime.now(timezone.utc) >= self._clip_end_time:
                        self._clip_recording = False
                        self._clip_end_time = None
                        if writer is not None:
                            await loop.run_in_executor(None, writer.release)
                            await self._save_recording(segment_path, segment_start, datetime.now(timezone.utc), writer)
                            writer = None
                        should_record = False

                if should_record:
                    now = datetime.now(timezone.utc)

                    # Start new segment if needed
                    if writer is None or (
                        segment_start
                        and (now - segment_start).total_seconds() >= SEGMENT_DURATION
                    ):
                        # Finalize previous segment
                        if writer is not None:
                            await loop.run_in_executor(None, writer.release)
                            await self._save_recording(segment_path, segment_start, now, writer)

                        segment_start = now
                        segment_path = self._segment_path(now)
                        os.makedirs(os.path.dirname(segment_path), exist_ok=True)

                        writer = create_segment_writer(
                            segment_path, fps, width, height
                        )

                    # Bound the write. stdin.write to ffmpeg blocks when the
                    # encoder stalls (slow disk, hung ffmpeg); left unbounded it
                    # freezes this whole loop, so a segment runs minutes past
                    # SEGMENT_DURATION while capturing almost nothing. On timeout
                    # drop the segment and reconnect instead of hanging.
                    try:
                        await asyncio.wait_for(
                            loop.run_in_executor(self._executor, writer.write, frame),
                            timeout=15.0,
                        )
                    except asyncio.TimeoutError:
                        logger.warning(
                            "Recording writer stalled for camera %s; closing segment",
                            self.camera_id,
                        )
                        await loop.run_in_executor(None, writer.release)
                        await self._save_recording(
                            segment_path, segment_start, datetime.now(timezone.utc), writer
                        )
                        writer = None
                        break
                elif self.recording_mode in ("on_motion", "on_object") and writer is not None:
                    # Stop recording when the post-capture window ends (the
                    # post-roll is applied in _should_record / the trigger
                    # handler by holding should_record true for
                    # recording_clip_post seconds after the last trigger).
                    await loop.run_in_executor(None, writer.release)
                    await self._save_recording(segment_path, segment_start, datetime.now(timezone.utc), writer)
                    writer = None

                # Maintain the on-disk pre-roll while idle (writer is None): keep
                # rolling short H.264 segments on disk so a future burst can
                # prepend the lead-in, without holding decoded frames in RAM.
                # Once the main writer is open we are already capturing live, so
                # the pre-roll pauses. Best-effort: a pre-roll failure must never
                # break the main recording path.
                if self.recording_mode in ("on_motion", "on_object", "clip") and writer is None:
                    try:
                        await self._preroll_write(loop, frame, fps, width, height)
                    except Exception:
                        logger.debug("pre-roll write failed for %s", self.camera_id, exc_info=True)

                # Yield control to event loop
                if pace_local_file:
                    expected_elapsed = frame_count / max(float(fps), 1.0)
                    actual_elapsed = time.monotonic() - file_started_at
                    await asyncio.sleep(max(0.0, expected_elapsed - actual_elapsed))
                else:
                    await asyncio.sleep(0)

        finally:
            if writer is not None:
                writer.release()
                if segment_path and segment_start:
                    await self._save_recording(
                        segment_path, segment_start, datetime.now(timezone.utc), writer
                    )
            cap.release()
            await self._discard_preroll()
            if self._redis:
                await self._redis.aclose()
                self._redis = None
            await self._update_camera_status("offline", "stream disconnected")

    def _resolve_capture_url(self) -> str | int:
        """Build final capture source based on stream type and auth.

        Mux-eligible types (rtsp, hls, usb-with-device, webcam) all
        resolve to a MediaMTX slug. Ingestion never talks to the camera
        directly for these. See :mod:`services.ingestion.mediamtx_mux`.

        Types without audio tracks (http_mjpeg, http_snapshot, file, and
        legacy direct-device USB) fall through to the upstream URL.
        """
        from services.ingestion.mediamtx_mux import mux_rtsp_url

        muxed = mux_rtsp_url(
            self.camera_id,
            self.stream_type,
            stream_url=self.stream_url,
            webcam_device=self.webcam_device,
        )
        if muxed is not None:
            return muxed

        if self.stream_type == STREAM_TYPE_USB:
            # Legacy direct-device access. No bridge, no mux.
            try:
                return int(self.stream_url)
            except ValueError:
                return self.stream_url

        if self.stream_type == STREAM_TYPE_FILE:
            return self.stream_url

        # HTTP MJPEG, HTTP snapshot, and any future non-muxable pullers.
        url = build_auth_url(self.stream_url, self.username, self.password)
        if self.auth_token and self.stream_type in (STREAM_TYPE_HTTP_MJPEG, STREAM_TYPE_HLS):
            separator = "&" if "?" in url else "?"
            url = f"{url}{separator}token={self.auth_token}"
        return url

    def _open_capture(self) -> cv2.VideoCapture | None:
        source = self._resolve_capture_url()
        logger.info("Opening %s source for camera %s", self.stream_type, self.camera_id)

        # Force FFmpeg backend for all network streams. The default OpenCV
        # backend on macOS/Windows wheels often lacks RTSP support, which
        # manifests as a 30s timeout on a perfectly healthy stream.
        # A FILE source pointed at a remote URL (e.g. the demo footage)
        # needs the FFmpeg backend. a local path uses the default one.
        file_is_remote = (
            self.stream_type == STREAM_TYPE_FILE
            and isinstance(source, str)
            and source.startswith(("http://", "https://", "rtsp://"))
        )
        streaming_types = (STREAM_TYPE_RTSP, STREAM_TYPE_HLS, STREAM_TYPE_HTTP_MJPEG, STREAM_TYPE_WEBCAM)
        if file_is_remote or self.stream_type in streaming_types:
            # RTSP over TCP is more reliable than default UDP across NAT.
            # stimeout is socket read timeout in microseconds. Without it,
            # OpenCV's FFmpeg wrapper can hang indefinitely on silent peers.
            if self.stream_type in (STREAM_TYPE_RTSP, STREAM_TYPE_WEBCAM):
                # stimeout is legacy socket read timeout. timeout is the
                # newer combined connect+read timeout. Setting both covers
                # whichever version OpenCV's bundled ffmpeg understands.
                os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = (
                    "rtsp_transport;tcp"
                    "|stimeout;10000000"
                    "|timeout;10000000"
                    "|max_delay;500000"
                )
            cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG)
        else:
            cap = cv2.VideoCapture(source)

        if not cap.isOpened():
            logger.error(
                "Failed to open %s stream for camera %s at %s",
                self.stream_type, self.camera_id, self.stream_url,
            )
            return None
        logger.info("Connected to camera %s via %s", self.camera_id, self.stream_type)
        return cap

    async def _process_snapshot_stream(self):
        """Poll HTTP snapshot endpoint at regular intervals."""
        import httpx

        await self._update_camera_status("live", "snapshot polling started")

        headers = {}
        auth = None
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"
        elif self.username:
            auth = httpx.BasicAuth(self.username, self.password or "")

        frame_count = 0

        try:
            async with httpx.AsyncClient(timeout=10, auth=auth, headers=headers) as client:
                while self._running:
                    try:
                        resp = await client.get(self.stream_url)
                        resp.raise_for_status()

                        # Decode JPEG to frame
                        img_array = np.frombuffer(resp.content, dtype=np.uint8)
                        frame = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
                        if frame is None:
                            logger.warning("Failed to decode snapshot from camera %s", self.camera_id)
                            await asyncio.sleep(self.snapshot_interval)
                            continue

                        # Update resolution on first frame
                        if frame_count == 0:
                            h, w = frame.shape[:2]
                            await self._update_camera_properties(w, h, 1.0 / self.snapshot_interval)

                        frame_count += 1

                        # Motion detection
                        if frame_count % MOTION_FRAME_INTERVAL == 0 or frame_count == 1:
                            motion_score = self._detect_motion(frame)
                            if motion_score > MOTION_THRESHOLD:
                                now = time.monotonic()
                                if now - self._last_motion_publish >= MOTION_COOLDOWN:
                                    self._last_motion_publish = now
                                    await self._publish_keyframe(frame, motion_score)

                            # MQTT periodic live frame (docs/integrations/mqtt.md).
                            try:
                                from services.integrations.mqtt import publishers as mqtt_pub

                                await mqtt_pub.maybe_publish_frame(self.camera_id, frame, _encode_jpeg)
                            except Exception:
                                logger.debug("mqtt frame publish failed", exc_info=True)

                    except httpx.HTTPError:
                        logger.warning("Snapshot fetch failed for camera %s", self.camera_id)

                    await asyncio.sleep(self.snapshot_interval)
        finally:
            if self._redis:
                await self._redis.aclose()
                self._redis = None
            await self._update_camera_status("offline", "snapshot polling stopped")

    def _detect_motion(self, frame: np.ndarray) -> float:
        """Simple frame-differencing motion detector. Returns a score 0..1."""
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        gray = cv2.GaussianBlur(gray, (21, 21), 0)

        if self._prev_gray is None:
            self._prev_gray = gray
            return 0.0

        delta = cv2.absdiff(self._prev_gray, gray)
        self._prev_gray = gray

        thresh = cv2.threshold(delta, 25, 255, cv2.THRESH_BINARY)[1]
        score = float(np.sum(thresh) / (thresh.size * 255))
        return score

    def _should_record(self, motion_score: float | None) -> bool:
        """Determine if the current frame should be recorded based on recording mode."""
        if self.recording_mode == "off":
            return False

        if self.recording_mode == "always":
            return True

        if self.recording_mode == "on_motion":
            if motion_score is not None and motion_score > MOTION_THRESHOLD:
                # Hold the recording open for recording_clip_post seconds after
                # the last motion frame (Frigate's post_capture / post-roll).
                self._motion_end_time = time.monotonic() + self.recording_clip_post
            return time.monotonic() < self._motion_end_time

        if self.recording_mode in ("on_object",):
            # Trigger state is updated asynchronously via _check_and_update_trigger
            return time.monotonic() < self._motion_end_time

        if self.recording_mode == "clip":
            return self._clip_recording

        return False

    async def _check_record_trigger(self) -> bool:
        """Check if perception pipeline set a recording trigger for this camera."""
        try:
            r = await self._get_redis()
            key = f"nurby:record_trigger:{self.camera_id}"
            return await r.exists(key) > 0
        except Exception:
            return False

    async def _check_and_update_trigger(self):
        """Check Redis for recording trigger and update internal state accordingly."""
        if self.recording_mode not in ("on_object", "clip"):
            return

        triggered = await self._check_record_trigger()
        if not triggered:
            return

        if self.recording_mode == "on_object":
            # Post-roll: keep recording recording_clip_post seconds past the
            # last object trigger (Frigate's post_capture).
            self._motion_end_time = time.monotonic() + self.recording_clip_post

        elif self.recording_mode == "clip" and not self._clip_recording:
            self._clip_recording = True
            self._clip_end_time = datetime.now(timezone.utc) + timedelta(seconds=self.recording_clip_post)

    async def _publish_keyframe(self, frame: np.ndarray, motion_score: float):
        """Encode frame as JPEG and publish to Redis stream for perception."""
        try:
            # Encode frame as JPEG (quality 85 for good balance of size and quality)
            ok, jpeg_buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if not ok:
                logger.warning("keyframe JPEG encode failed; skipping publish")
                return
            jpeg_bytes = jpeg_buf.tobytes()

            # Carry the HAR runner's current track boxes so perception can bind faces to
            # them and write the cross-service identity map. Empty/"[]" when HAR is off, so
            # this is backward-compatible (the "v" field versions the payload).
            import json as _json

            from services.ingestion import har_hook

            try:
                har_tracks = _json.dumps(har_hook.current_tracks(self.camera_id))
            except Exception:
                har_tracks = "[]"

            r = await self._get_redis()
            await r.xadd(
                REDIS_STREAM_KEY,
                {
                    "camera_id": str(self.camera_id),
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "motion_score": str(round(motion_score, 4)),
                    "frame": jpeg_bytes,
                    "v": "2",
                    "har_tracks": har_tracks,
                },
                maxlen=REDIS_STREAM_MAXLEN,
                approximate=True,
            )
            logger.debug("Published motion keyframe for camera %s", self.camera_id)
        except Exception:
            logger.exception("Failed to publish keyframe to Redis")

        # MQTT motion fan-out (docs/integrations/mqtt.md): publishes the
        # ON edge on the first keyframe after quiet; the manager loop
        # sweeps the delayed OFF.
        try:
            from services.integrations.mqtt import publishers as mqtt_pub

            await mqtt_pub.note_motion(self.camera_id, mqtt_pub.slug_for(self.camera_id) or "")
        except Exception:
            logger.debug("mqtt motion publish failed", exc_info=True)

    def _segment_path(self, start: datetime) -> str:
        date_dir = start.strftime("%Y-%m-%d")
        filename = f"{self.camera_id}_{start.strftime('%H%M%S')}.mp4"
        return os.path.join(self._recordings_root, str(self.camera_id), date_dir, filename)

    # ── Pre-capture (pre-roll) on-disk rolling segments ──
    #
    # While idle in a record-on-trigger mode we keep short H.264 segments on
    # disk (never decoded frames in RAM) and retain just enough to cover
    # recording_clip_pre seconds. On a trigger they are promoted to real
    # Recording rows so the clip has lead-in. Staged under a per-camera
    # `.preroll` dir so orphans (from a crash) are trivial to wipe and never
    # pollute the dated recording dirs.

    def _preroll_dir(self) -> str:
        return os.path.join(self._recordings_root, str(self.camera_id), ".preroll")

    def _preroll_temp_path(self, start: datetime) -> str:
        # microseconds keep temp names unique even for sub-second rotations
        return os.path.join(self._preroll_dir(), f"{start.strftime('%H%M%S_%f')}.mp4")

    def _clear_preroll_dir(self) -> None:
        """Remove all staged pre-roll temp segments for this camera."""
        try:
            shutil.rmtree(self._preroll_dir(), ignore_errors=True)
        except Exception:
            logger.debug("failed clearing pre-roll dir for %s", self.camera_id, exc_info=True)

    @staticmethod
    def _unlink_quiet(path: str | None) -> None:
        if not path:
            return
        try:
            os.remove(path)
        except OSError:
            pass

    def _preroll_trim(self, now: datetime) -> None:
        """Drop finalized pre-roll segments no longer needed to cover
        recording_clip_pre seconds of lead-in, deleting their files.

        Keeps the minimal newest suffix whose oldest segment still starts at or
        before ``now - recording_clip_pre`` (so coverage stays >= the configured
        pre-roll), which bounds over-capture to under one rotation interval.
        """
        while len(self._preroll_done) >= 2:
            second_start = self._preroll_done[1][1]
            if (now - second_start).total_seconds() >= self.recording_clip_pre:
                old = self._preroll_done.pop(0)
                self._unlink_quiet(old[0])
            else:
                break

    async def _preroll_write(self, loop, frame, fps: float, width: int, height: int) -> None:
        """Write one idle frame into the rolling pre-roll segment, rotating every
        recording_clip_pre seconds."""
        now = datetime.now(timezone.utc)
        if self._preroll_writer is None:
            os.makedirs(self._preroll_dir(), exist_ok=True)
            self._preroll_start = now
            self._preroll_path = self._preroll_temp_path(now)
            self._preroll_writer = create_segment_writer(self._preroll_path, fps, width, height)
        self._preroll_writer.write(frame)

        rotate_after = max(1, int(self.recording_clip_pre))
        if self._preroll_start and (now - self._preroll_start).total_seconds() >= rotate_after:
            writer, path, start = self._preroll_writer, self._preroll_path, self._preroll_start
            self._preroll_writer = None
            self._preroll_path = None
            self._preroll_start = None
            await loop.run_in_executor(None, writer.release)
            if path and start:
                self._preroll_done.append((path, start, now))
                self._preroll_trim(now)

    async def _promote_preroll(self, loop) -> None:
        """Promote retained pre-roll segments to real recordings at burst start.

        Best-effort: any failure here just costs lead-in, never the burst. The
        promoted segments end at ~now, and the main writer starts at now, so
        they play contiguously with the burst.
        """
        try:
            # Finalize the in-progress idle segment first.
            if self._preroll_writer is not None:
                now = datetime.now(timezone.utc)
                writer, path, start = self._preroll_writer, self._preroll_path, self._preroll_start
                self._preroll_writer = None
                self._preroll_path = None
                self._preroll_start = None
                await loop.run_in_executor(None, writer.release)
                if path and start:
                    self._preroll_done.append((path, start, now))

            # Promote oldest -> newest so recordings are chronological.
            for path, start, end in self._preroll_done:
                dest = self._segment_path(start)
                try:
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    os.replace(path, dest)  # atomic within the recordings mount
                    await self._save_recording(dest, start, end)
                except Exception:
                    logger.debug("failed promoting pre-roll segment %s", path, exc_info=True)
                    self._unlink_quiet(path)
        finally:
            self._preroll_done.clear()

    async def _discard_preroll(self) -> None:
        """Tear down pre-roll state without promoting (stream ending). Drops the
        active writer and every staged temp file."""
        try:
            if self._preroll_writer is not None:
                writer = self._preroll_writer
                self._preroll_writer = None
                try:
                    loop = asyncio.get_running_loop()
                    await loop.run_in_executor(None, writer.release)
                except Exception:
                    pass
            for path, _s, _e in self._preroll_done:
                self._unlink_quiet(path)
            self._unlink_quiet(self._preroll_path)
        finally:
            self._preroll_done.clear()
            self._preroll_path = None
            self._preroll_start = None
            self._clear_preroll_dir()

    async def _update_camera_status(self, status: str, reason: str | None = None):
        previous = self._last_status
        self._last_status = status
        # Track the latest reason even when the status itself is unchanged
        # (offline -> offline with a refined reason), so the retry hint can
        # surface it. The status-log row below is only written on a real
        # status transition.
        self._last_reason = reason
        if status in ("live", "recording"):
            # Signal run() that this cycle reached the camera, resetting the
            # reconnect backoff.
            self._connected_this_cycle = True

        try:
            async with async_session() as db:
                camera = await db.get(Camera, self.camera_id)
                if camera:
                    camera.status = status
                    await db.commit()

                # Log transition if status actually changed
                if previous != status:
                    log = CameraStatusLog(
                        camera_id=self.camera_id,
                        status=status,
                        previous_status=previous,
                        reason=reason,
                    )
                    db.add(log)
                    await db.commit()
                    logger.info(
                        "Camera %s status. %s -> %s%s",
                        self.camera_id, previous or "unknown", status,
                        f" ({reason})" if reason else "",
                    )
                    await self._publish_status_transition(
                        camera, status, previous, reason
                    )
        except Exception:
            logger.exception("Failed to update camera status")

    async def _publish_status_transition(
        self, camera, status: str, previous: str | None, reason: str | None
    ) -> None:
        """Push offline/online edges onto the camera-status stream so the
        rule engine (perception process) can fire camera_offline and
        camera_online rules. Best-effort. a Redis hiccup must never take
        down the status write itself."""
        edge = classify_status_transition(status, previous)
        if edge is None:
            return
        try:
            r = await self._get_redis()
            await r.xadd(
                CAMERA_STATUS_STREAM_KEY,
                {
                    "camera_id": str(self.camera_id),
                    "camera_name": (camera.name if camera else "") or "",
                    "camera_status": edge,
                    "previous_status": previous or "",
                    "reason": reason or "",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                },
                maxlen=CAMERA_STATUS_STREAM_MAXLEN,
                approximate=True,
            )
        except Exception:
            logger.exception(
                "Failed to publish camera status transition for %s", self.camera_id
            )

    async def _content_health_on(self) -> bool:
        """Whether content-health detection is enabled, cached briefly.

        Enabled when the per-camera ``content_health_enabled`` flag is set
        (issue #212) OR the global ``content_health_enabled`` app setting is
        on. The per-path toggles (freeze / obscuration) are read alongside so
        each detector path is individually controllable per camera.
        """
        now = time.monotonic()
        if now - self._content_setting_checked >= CONTENT_HEALTH_SETTING_TTL:
            self._content_setting_checked = now
            global_on = False
            try:
                from shared.app_settings import get_setting
                global_on = bool(await get_setting("content_health_enabled", False))
            except Exception:
                global_on = False
            cam_on, freeze, obscure, scene_baseline = False, True, True, False
            camera = None
            try:
                async with async_session() as db:
                    camera = await db.get(Camera, self.camera_id)
                    if camera is not None:
                        cam_on = bool(getattr(camera, "content_health_enabled", False))
                        freeze = bool(getattr(camera, "freeze_detection_enabled", True))
                        obscure = bool(getattr(camera, "obscuration_detection_enabled", True))
                        scene_baseline = bool(getattr(camera, "scene_baseline_detection_enabled", False))
            except Exception:
                pass
            self._content_enabled = global_on or cam_on
            # Rebuild the detector if the per-path flags changed.
            scene_change = bool(getattr(camera, "scene_change_detection_enabled", False)) if camera is not None else False
            if (freeze, obscure, scene_change, scene_baseline) != (
                self._content_detect_freeze, self._content_detect_obscure,
                self._content_detect_scene_change, self._content_detect_scene_baseline,
            ):
                self._content_detect_freeze = freeze
                self._content_detect_obscure = obscure
                self._content_detect_scene_change = scene_change
                self._content_detect_scene_baseline = scene_baseline
                self._content_detector = None
        return self._content_enabled

    async def _run_content_health(self, frame) -> None:
        """Sample the frame for freeze/obscuration and publish degraded /
        recovered edges. Self-throttles; no-op unless enabled."""
        now = time.monotonic()
        if now - self._content_last_sample < CONTENT_HEALTH_SAMPLE_SECONDS:
            return
        self._content_last_sample = now
        if not await self._content_health_on():
            return
        if self._content_detector is None:
            from services.ingestion.content_health import ContentHealthDetector
            self._content_detector = ContentHealthDetector(
                detect_freeze=self._content_detect_freeze,
                detect_obscure=self._content_detect_obscure,
                detect_scene_change=self._content_detect_scene_change,
            )
        ahash, variance = await asyncio.to_thread(_frame_features, frame)
        edge = self._content_detector.update(ahash, variance, now)
        if edge is not None:
            await self._publish_content_health(edge, self._content_detector.reason)
        if self._content_detect_scene_baseline and now - self._content_last_vlm_check >= CONTENT_HEALTH_VLM_INTERVAL:
            self._content_last_vlm_check = now
            try:
                await self._run_content_health_vlm(frame, now)
            except Exception:
                logger.debug("content-health VLM check failed", exc_info=True)

    async def _run_content_health_vlm(self, frame, now: float) -> None:
        """Ask the configured VLM whether the current composition matches
        the learned camera baseline. This is deliberately hourly and only
        runs when the operator enabled the VLM path."""
        from services.ingestion.content_health import parse_scene_health_response
        from services.perception.baseline import camera_baseline, format_baseline_context
        from services.perception.vlm import VLMClient, get_active_provider

        # The existing CLIP gate is the cheap boring-scene veto. A skipped
        # frame is not evidence of degradation.
        try:
            from services.perception.vlm_gate import maybe_skip_via_gate
            decision = await maybe_skip_via_gate(frame, enabled=True)
            if not decision.allow:
                return
        except Exception:
            logger.debug("content-health VLM gate failed; continuing", exc_info=True)

        provider = await get_active_provider()
        if provider is None:
            return
        async with async_session() as db:
            baseline = await camera_baseline(db, self.camera_id, datetime.now(timezone.utc))
        if not baseline:
            return
        context = format_baseline_context(
            baseline, {"labels": {}, "known_faces": [], "unknown_faces": 0}
        )
        system_prompt = (
            "You are checking a security camera's composition, not ordinary activity. "
            "Return JSON only: {\"expected_scene\":true/false,"
            "\"confidence\":0..1,\"reason\":\"short explanation\"}. "
            "Ignore temporary people, vehicles, lighting, and weather changes. "
            "Set false only for a sustained-looking re-aim, wall, obstruction, or"
            " composition that clearly contradicts the normal baseline."
        )
        estimated_in, estimated_out, estimated_cost = estimate_vlm_usage(
            provider,
            system_prompt=system_prompt,
            user_prompt=context,
            output_text=None,
            model=getattr(provider, "default_model", None),
            image_tokens=765,
        )
        budget = await check_perception_budget(
            str(self.camera_id),
            estimated_cost_cents=estimated_cost,
            estimated_tokens=estimated_in + estimated_out,
        )
        if not budget.allowed:
            if _cost_only_budget_fallback_allowed(provider, budget):
                async with async_session() as db:
                    provider = await db.scalar(
                        select(Provider)
                        .where(Provider.kind == "ollama", Provider.active.is_(True))
                        .limit(1)
                    )
                if provider is None:
                    logger.info(
                        "skipping content-health VLM check for %s: %s",
                        self.camera_id,
                        budget.reason,
                    )
                    return
                logger.info(
                    "perception budget reached for content health; using local Ollama fallback"
                )
            else:
                logger.info(
                    "skipping content-health VLM check for %s: %s",
                    self.camera_id,
                    budget.reason,
                )
                return
        client = VLMClient()
        text = await client.describe(
            frame,
            [],
            provider,
            system_prompt=system_prompt,
            max_tokens=120,
            extra_context=context,
            camera_id=str(self.camera_id),
        )
        native_usage = client.last_usage
        actual_in = actual_out = actual_cost = None
        if isinstance(native_usage, dict):
            try:
                actual_in = int(native_usage.get("tokens_in", 0))
                actual_out = int(native_usage.get("tokens_out", 0))
                actual_cost = estimate_cost(
                    getattr(provider, "kind", None),
                    getattr(provider, "default_model", None),
                    actual_in,
                    actual_out,
                )
            except (TypeError, ValueError):
                actual_in = actual_out = actual_cost = None
        await record_vlm_usage(
            provider,
            workload="content_health",
            system_prompt=system_prompt,
            user_prompt=context,
            output_text=text,
            camera_id=str(self.camera_id),
            model=getattr(provider, "default_model", None),
            actual_tokens_in=actual_in,
            actual_tokens_out=actual_out,
            actual_cost_cents=actual_cost,
        )
        parsed = parse_scene_health_response(text)
        if parsed is None:
            return
        expected, confidence, reason = parsed
        edge = self._content_detector.update_vlm(expected, confidence, now)
        if edge is not None:
            await self._publish_content_health(edge, reason or self._content_detector.reason)

    async def _publish_content_health(self, edge: str, reason: str | None) -> None:
        """Emit a ``degraded`` / ``recovered`` edge on the camera-status
        stream and log it, WITHOUT changing the camera's primary status: a
        frozen or obscured camera is still streaming, so recording/live must
        stay untouched. The perception rule engine matches these to the
        ``camera_degraded`` / ``camera_recovered`` triggers (#212)."""
        try:
            async with async_session() as db:
                camera = await db.get(Camera, self.camera_id)
                cam_name = (camera.name if camera else "") or ""
                db.add(CameraStatusLog(
                    camera_id=self.camera_id,
                    status=edge,  # "degraded" | "recovered"
                    previous_status=self._last_status,
                    reason=reason or edge,
                ))
                await db.commit()
        except Exception:
            logger.exception("Failed to log content-health edge for %s", self.camera_id)
            cam_name = ""
        try:
            r = await self._get_redis()
            await r.xadd(
                CAMERA_STATUS_STREAM_KEY,
                {
                    "camera_id": str(self.camera_id),
                    "camera_name": cam_name,
                    "camera_status": edge,
                    "previous_status": self._last_status or "",
                    "reason": reason or "",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                },
                maxlen=CAMERA_STATUS_STREAM_MAXLEN,
                approximate=True,
            )
            logger.info("Camera %s content-health. %s (%s)", self.camera_id, edge, reason)
        except Exception:
            logger.exception("Failed to publish content-health edge for %s", self.camera_id)

    async def _update_camera_properties(self, width: int, height: int, fps: float):
        try:
            async with async_session() as db:
                camera = await db.get(Camera, self.camera_id)
                if camera:
                    camera.width = width
                    camera.height = height
                    camera.fps = fps
                    await db.commit()
        except Exception:
            logger.exception("Failed to update camera properties")

    def _write_thumbnail(self, file_path: str) -> str | None:
        """Extract one frame from a finished segment as its grid preview.

        Recordings had a thumbnail_path column and an <img> in the grid,
        but nothing ever populated the file, so every card rendered a
        gray placeholder. Best-effort: a recording without a thumbnail
        is still a valid recording."""
        try:
            cap = cv2.VideoCapture(file_path)
            try:
                # A frame a second in avoids the black/garbage first frame
                # some encoders produce.
                cap.set(cv2.CAP_PROP_POS_MSEC, 1000)
                ok, frame = cap.read()
                if not ok:
                    cap.set(cv2.CAP_PROP_POS_MSEC, 0)
                    ok, frame = cap.read()
                if not ok:
                    return None
            finally:
                cap.release()
            h, w = frame.shape[:2]
            if w > 480:
                frame = cv2.resize(frame, (480, max(1, int(h * 480 / w))))
            thumb_dir = os.path.join(settings.thumbnails_path, "recordings")
            os.makedirs(thumb_dir, exist_ok=True)
            base = os.path.splitext(os.path.basename(file_path))[0]
            thumb_path = os.path.join(thumb_dir, f"{base}.jpg")
            if not cv2.imwrite(thumb_path, frame, [cv2.IMWRITE_JPEG_QUALITY, 80]):
                return None
            return thumb_path
        except Exception:
            logger.exception("Thumbnail extraction failed for %s", file_path)
            return None

    async def _save_recording(
        self, file_path: str, started_at: datetime, ended_at: datetime, writer=None
    ):
        try:
            _sz = safe_getsize(file_path)
            file_size = _sz if _sz else None
            # Prefer the real encoded length (frames / fps) over wall-clock. A
            # stalled or slow stream can hold a segment open far longer than the
            # video it actually captured, and a wall-clock duration then makes
            # the DB claim minutes of footage for a few seconds of file -- which
            # breaks the scrubber and makes moments impossible to find. Derive
            # ended_at from the real duration too, so the timeline geometry
            # matches the file.
            encoded = getattr(writer, "encoded_seconds", None)
            if encoded and encoded > 0:
                duration = float(encoded)
                ended_at = started_at + timedelta(seconds=duration)
            else:
                duration = (ended_at - started_at).total_seconds()
            loop = asyncio.get_running_loop()
            thumbnail_path = await loop.run_in_executor(
                None, self._write_thumbnail, file_path
            )

            async with async_session() as db:
                recording = Recording(
                    camera_id=self.camera_id,
                    file_path=file_path,
                    started_at=started_at,
                    ended_at=ended_at,
                    duration_seconds=duration,
                    file_size_bytes=file_size,
                    thumbnail_path=thumbnail_path,
                )
                db.add(recording)
                await db.commit()
                await db.refresh(recording)
                logger.info("Saved recording segment %s (%.1fs)", file_path, duration)

                # Alerts can fire while this segment is still open. Once the
                # finalized Recording exists, attach any matching events that
                # were waiting for it. Never overwrite an already-resolved
                # clip, and keep the association bounded to this camera and
                # segment window.
                await db.execute(
                    update(Event)
                    .where(Event.camera_id == self.camera_id)
                    .where(Event.recording_id.is_(None))
                    .where(Event.fired_at >= started_at)
                    .where(Event.fired_at <= ended_at)
                    .values(recording_id=recording.id)
                )
                await db.commit()

                # Kick off privacy-blur pass. Checks whether any protected
                # person is configured before opening the file.
                try:
                    from services.ingestion.blur_worker import schedule as schedule_blur
                    schedule_blur(recording.id)
                except Exception:
                    logger.exception("Failed to schedule blur for %s", recording.id)

                # Native FTP/S3 (issues #269, #270): a camera with a remote storage
                # profile uploads this segment via the ingestion upload
                # worker. The local copy is the buffer until then.
                try:
                    from shared.remote_storage import remote_target_for

                    target = await remote_target_for(self.camera_id)
                    if target is not None:
                        from shared.remote_storage import remote_path_for

                        profile_id, remote_root = target
                        recording.remote_state = "pending"
                        recording.remote_profile_id = uuid.UUID(profile_id)
                        recording.remote_path = remote_path_for(remote_root, file_path)
                        await db.commit()
                except Exception:
                    logger.debug("remote pending marking failed", exc_info=True)
        except Exception:
            logger.exception("Failed to save recording metadata")
