import asyncio
import glob
import logging
import os
import platform
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from urllib.parse import quote, urlparse, urlsplit

import cv2
import httpx
import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from services.api.camera_probe import (
    ERROR_HINTS,
    parse_target,
    probe_rtsp_describe,
    probe_tcp,
)
from services.api.motion_query import DEFAULT_BUCKET_SECONDS
from services.discovery.onvif import (
    discover_onvif_cameras,
    ptz_probe,
    ptz_continuous_move,
    ptz_get_presets,
    ptz_goto_preset,
    ptz_stop,
)
from shared.auth import get_current_user, require_admin, require_query_token
from shared.camera_access import (
    ALL,
    AllowedCameras,
    allowed_camera_ids,
    apply_camera_filter,
)
from shared.camera_secrets import seal, unseal
from shared.config import settings
from shared.database import get_db
from shared.models import Camera, CameraStatusLog, PackageLifecycleRecord, User
from shared.redis_keys import live_motion_stream_key, motion_stream_key
from shared.schemas import (
    CameraCreate,
    CameraReorderItem,
    CameraStatusLogResponse,
    CameraUpdate,
)

logger = logging.getLogger("nurby.api.cameras")

# Redis key prefix for signaling stream restart to manager
RESTART_KEY_PREFIX = "nurby:stream_restart:"


def _require_claimed_for_remote_camera_write(user: User, request: Request | None) -> None:
    """Do not let a remote browser add cameras before claiming the install."""
    if not getattr(user, "is_provisional", False) or settings.allow_open_admin or request is None:
        return
    local = False
    for value in (request.headers.get("origin"), request.headers.get("referer")):
        if not value:
            continue
        try:
            host = urlparse(value).hostname
        except ValueError:
            host = None
        if host in {"localhost", "127.0.0.1", "::1"}:
            local = True
            break
    if not local and request.client and request.client.host in {"localhost", "127.0.0.1", "::1"}:
        local = True
    if not local:
        raise HTTPException(
            status_code=403,
            detail="Claim this Nurby account before adding cameras from another device.",
        )


def _camera_to_response(camera: Camera) -> dict:
    """Convert Camera model to response dict, masking credentials."""
    data = {c.name: getattr(camera, c.name) for c in Camera.__table__.columns}
    data["has_credentials"] = bool(camera.username or camera.auth_token)
    # Never expose raw credentials in API responses
    data.pop("username", None)
    data.pop("password", None)
    data.pop("auth_token", None)
    return data


# Written by the ingestion stream worker while a camera is reconnecting.
CAMERA_RETRY_KEY_PREFIX = "nurby:camera_retry:"


async def _attach_retry_hints(responses: list[dict]) -> list[dict]:
    """Attach ``next_retry_at`` / ``retry_delay_seconds`` from the ingestion
    worker's Redis hint so the UI can show a live reconnect countdown for an
    offline camera. Best-effort. a Redis hiccup just omits the countdown."""
    for c in responses:
        c.setdefault("next_retry_at", None)
        c.setdefault("retry_delay_seconds", None)
    if not responses:
        return responses
    try:
        import json
        import redis.asyncio as aioredis

        r = aioredis.from_url(settings.redis_url)
        keys = [f"{CAMERA_RETRY_KEY_PREFIX}{c['id']}" for c in responses]
        vals = await r.mget(keys)
        await r.aclose()
        for c, v in zip(responses, vals):
            if not v:
                continue
            try:
                hint = json.loads(v)
                c["next_retry_at"] = hint.get("next_retry_at")
                c["retry_delay_seconds"] = hint.get("delay_seconds")
                # The worker's live reason is fresher than the status-log row
                # (which is only written on a status transition, so an
                # offline -> offline reason refinement never lands there).
                if hint.get("reason"):
                    c["status_reason"] = hint["reason"]
            except (ValueError, TypeError):
                pass
    except Exception:
        logger.debug("Failed to attach camera retry hints", exc_info=True)
    return responses


router = APIRouter()

_device_probe_pool = ThreadPoolExecutor(max_workers=4)


async def _require_camera_in_scope(
    camera_id: uuid.UUID, current_user: User, db: AsyncSession
) -> None:
    """404 when ``camera_id`` is outside the caller's camera ACL (issue #40).

    Single-camera reads (GET, frame, live-detections) scope on the path
    param itself. Returns 404 rather than 403 so a restricted user cannot
    probe which camera ids exist. No-op for admins / explicit all-mode users
    (``ALL``)."""
    allowed: AllowedCameras = await allowed_camera_ids(current_user, db)
    if allowed is ALL:
        return
    if camera_id not in allowed:
        raise HTTPException(status_code=404, detail="Camera not found")


class DiscoveredDevice(BaseModel):
    index: int
    path: str
    name: str
    resolution: str


def _probe_device(index: int, path: str) -> DiscoveredDevice | None:
    """Try opening a single video device and grab a test frame.

    Returns a DiscoveredDevice if the device works, None otherwise.
    This runs in a thread because cv2.VideoCapture blocks.
    """
    import cv2  # noqa: import here so the module loads only when needed

    cap = None
    try:
        cap = cv2.VideoCapture(index)
        if not cap.isOpened():
            return None

        # Grab a test frame to confirm the device actually works
        ret, _ = cap.read()
        if not ret:
            return None

        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        resolution = f"{width}x{height}" if width and height else "unknown"

        # Try to get a backend name for friendlier display
        backend = cap.getBackendName() if hasattr(cap, "getBackendName") else ""
        device_name = f"Camera {index}"
        if backend:
            device_name = f"Camera {index} ({backend})"

        return DiscoveredDevice(
            index=index,
            path=path,
            name=device_name,
            resolution=resolution,
        )
    except Exception:
        return None
    finally:
        if cap is not None:
            cap.release()


async def _probe_with_timeout(index: int, path: str, timeout: float = 2.0) -> DiscoveredDevice | None:
    """Run the blocking probe in a thread pool with a timeout."""
    loop = asyncio.get_running_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(_device_probe_pool, _probe_device, index, path),
            timeout=timeout,
        )
        return result
    except (asyncio.TimeoutError, Exception):
        return None


@router.get("/devices", response_model=list[DiscoveredDevice])
async def discover_devices(_current_user: User = Depends(get_current_user)):
    """Scan for available USB and local video capture devices.

    Probes indices 0 through 9. On Linux, also scans /dev/video* paths.
    Each probe runs in a thread pool with a 2-second timeout to avoid
    hanging on unresponsive devices.
    """
    candidates: list[tuple[int, str]] = []

    if platform.system() == "Linux":
        video_paths = sorted(glob.glob("/dev/video*"))
        seen_indices: set[int] = set()
        for vp in video_paths:
            # Extract the numeric index from /dev/videoN
            suffix = vp.replace("/dev/video", "")
            try:
                idx = int(suffix)
                candidates.append((idx, vp))
                seen_indices.add(idx)
            except ValueError:
                continue
        # Fill in any indices 0-9 not already covered
        for i in range(10):
            if i not in seen_indices:
                candidates.append((i, str(i)))
    else:
        # macOS / Windows. Just probe indices 0-9
        candidates = [(i, str(i)) for i in range(10)]

    tasks = [_probe_with_timeout(idx, path) for idx, path in candidates]
    results = await asyncio.gather(*tasks)

    devices = [d for d in results if d is not None]
    return devices


class DiscoveredOnvifDevice(BaseModel):
    ip: str
    port: int
    name: str
    manufacturer: str
    model: str
    firmware: str | None
    onvif_url: str
    stream_url: str | None
    profiles: list[str]
    auth_required: bool
    resolution: str | None
    already_added: bool = False


@router.get("/{camera_id}/preview")
async def preview_local_file(
    camera_id: uuid.UUID,
    user_id: uuid.UUID = Depends(lambda token=Query(default=None): require_query_token(token)),
    db: AsyncSession = Depends(get_db),
):
    """Serve a local file-camera fixture to the browser.

    A browser cannot read the container's ``/demo`` path directly, and a
    local file is not a MediaMTX stream. Keep this endpoint limited to the
    read-only fixture directory and enforce the same camera ACL as the rest
    of the camera UI. Production deployments without the sample overlay get
    a normal 404 because the file is not present.
    """
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid user")
    camera = await db.get(Camera, camera_id)
    if camera is None or camera.stream_type != "file":
        raise HTTPException(status_code=404, detail="File camera not found")
    allowed = await allowed_camera_ids(user, db)
    if allowed is not ALL and camera_id not in allowed:
        raise HTTPException(status_code=403, detail="Camera access denied")
    source = os.path.realpath(camera.stream_url or "")
    fixture_root = os.path.realpath("/demo")
    if not source.startswith(fixture_root + os.sep):
        raise HTTPException(status_code=404, detail="Local fixture not found")
    if not os.path.isfile(source):
        raise HTTPException(status_code=404, detail="Local fixture not found")
    return FileResponse(source, media_type="video/mp4", filename=os.path.basename(source))


@router.post("/{camera_id}/whep")
async def proxy_whep(
    camera_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Proxy WHEP signaling through Nurby's camera ACL.

    MediaMTX is an internal transport service, not an authorization layer.
    Keeping the SDP exchange here means a browser cannot request an arbitrary
    relay path by bypassing the API camera scope.
    """
    allowed = await allowed_camera_ids(current_user, db)
    if allowed is not ALL and camera_id not in allowed:
        raise HTTPException(status_code=404, detail="Camera not found")
    camera = await db.get(Camera, camera_id)
    if camera is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    from services.ingestion.mediamtx_mux import mux_slug

    slug = mux_slug(camera.id, camera.stream_type, camera.stream_url, camera.webcam_device)
    if not slug:
        raise HTTPException(status_code=409, detail="Camera does not have a live relay")
    body = await request.body()
    if not body or len(body) > 256 * 1024:
        raise HTTPException(status_code=400, detail="Invalid SDP offer")
    relay_url = f"{settings.mediamtx_http_url.rstrip('/')}/{slug}/whep"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            relay = await client.post(
                relay_url,
                content=body,
                headers={"Content-Type": "application/sdp", "Accept": "application/sdp"},
            )
    except httpx.HTTPError as exc:
        logger.warning("WHEP relay unavailable for camera %s: %s", camera_id, exc)
        raise HTTPException(status_code=503, detail="Live relay unavailable") from exc
    if relay.status_code >= 400:
        raise HTTPException(status_code=503, detail="Live relay rejected the camera session")
    headers = {}
    if relay.headers.get("content-type"):
        headers["content-type"] = relay.headers["content-type"]
    location = relay.headers.get("location")
    if location:
        session_id = urlsplit(location).path.rstrip("/").rsplit("/", 1)[-1]
        if session_id and session_id not in {slug, "whep"} and "/" not in session_id:
            headers["location"] = f"/api/cameras/{camera_id}/whep/{quote(session_id, safe='') }"
    return Response(content=relay.content, status_code=relay.status_code, headers=headers)


async def _proxy_whep_session(
    camera_id: uuid.UUID,
    session_id: str,
    request: Request,
    method: str,
    current_user: User,
    db: AsyncSession,
):
    allowed = await allowed_camera_ids(current_user, db)
    if allowed is not ALL and camera_id not in allowed:
        raise HTTPException(status_code=404, detail="Camera not found")
    camera = await db.get(Camera, camera_id)
    if camera is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    from services.ingestion.mediamtx_mux import mux_slug

    slug = mux_slug(camera.id, camera.stream_type, camera.stream_url, camera.webcam_device)
    if not slug or not session_id or "/" in session_id or ".." in session_id:
        raise HTTPException(status_code=404, detail="WHEP session not found")
    relay_url = f"{settings.mediamtx_http_url.rstrip('/')}/{quote(slug, safe='')}/whep/{quote(session_id, safe='')}"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            relay = await client.request(
                method,
                relay_url,
                content=await request.body() if method == "PATCH" else None,
                headers={"Content-Type": "application/trickle-ice-sdpfrag"} if method == "PATCH" else None,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Live relay unavailable") from exc
    if relay.status_code >= 400:
        raise HTTPException(status_code=503, detail="Live relay rejected the session request")
    return Response(status_code=relay.status_code, content=relay.content)


@router.patch("/{camera_id}/whep/{session_id}")
async def patch_whep_session(
    camera_id: uuid.UUID,
    session_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await _proxy_whep_session(camera_id, session_id, request, "PATCH", current_user, db)


@router.delete("/{camera_id}/whep/{session_id}")
async def delete_whep_session(
    camera_id: uuid.UUID,
    session_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await _proxy_whep_session(camera_id, session_id, request, "DELETE", current_user, db)


@router.get("/{camera_id}/hls/{resource:path}")
async def proxy_hls(
    camera_id: uuid.UUID,
    resource: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Proxy HLS playlists/segments through the same camera ACL as WHEP."""
    allowed = await allowed_camera_ids(current_user, db)
    if allowed is not ALL and camera_id not in allowed:
        raise HTTPException(status_code=404, detail="Camera not found")
    camera = await db.get(Camera, camera_id)
    if camera is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    from services.ingestion.mediamtx_mux import mux_slug

    slug = mux_slug(camera.id, camera.stream_type, camera.stream_url, camera.webcam_device)
    if not slug or not resource or ".." in resource.split("/"):
        raise HTTPException(status_code=404, detail="HLS resource not found")
    relay_url = (
        f"{settings.mediamtx_hls_url.rstrip('/')}/"
        f"{quote(slug, safe='')}/{quote(resource.lstrip('/'), safe='/')}"
    )
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            relay = await client.get(relay_url)
    except httpx.HTTPError as exc:
        logger.warning("HLS relay unavailable for camera %s: %s", camera_id, exc)
        raise HTTPException(status_code=503, detail="Live relay unavailable") from exc
    if relay.status_code >= 400:
        raise HTTPException(status_code=503, detail="Live relay rejected the resource")
    content_type = relay.headers.get("content-type", "application/octet-stream")
    return Response(content=relay.content, status_code=relay.status_code, media_type=content_type.split(";", 1)[0])


@router.get("/personas")
async def list_personas(_current_user: User = Depends(get_current_user)) -> dict:
    """Camera personas, for both clients (see shared/camera_personas.py).

    Registered ahead of /{camera_id}, like /discover, so the literal path
    is not parsed as a uuid.
    """
    from shared.camera_personas import AUDIO_FIELDS, CAMERA_PERSONAS

    return {
        "personas": CAMERA_PERSONAS,
        # So a client can split the patch without a second source of
        # truth for which fields belong to the audio endpoint.
        "audio_fields": sorted(AUDIO_FIELDS),
    }


@router.get("/discover", response_model=list[DiscoveredOnvifDevice])
async def discover_onvif(
    timeout: int = Query(default=5, ge=1, le=15),
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Scan the local network for ONVIF-compatible IP cameras.

    Uses WS-Discovery multicast to find devices, then queries each
    one for manufacturer info, stream profiles, and RTSP URLs.
    """
    try:
        devices = await discover_onvif_cameras(timeout=float(timeout))
    except Exception:
        # Discovery should never crash the server
        devices = []

    if not devices:
        return []

    # Cross-reference discovered IPs and stream URLs against existing cameras
    result = await db.execute(select(Camera))
    existing_cameras = result.scalars().all()

    existing_ips: set[str] = set()
    existing_urls: set[str] = set()
    for cam in existing_cameras:
        existing_urls.add(cam.stream_url.lower())
        # Extract IP from existing stream URLs
        try:
            from urllib.parse import urlparse as _urlparse

            parsed = _urlparse(cam.stream_url)
            if parsed.hostname:
                existing_ips.add(parsed.hostname)
        except Exception:
            pass

    response: list[DiscoveredOnvifDevice] = []
    for dev in devices:
        already_added = False
        if dev.get("ip") in existing_ips:
            already_added = True
        if dev.get("stream_url") and dev["stream_url"].lower() in existing_urls:
            already_added = True

        response.append(
            DiscoveredOnvifDevice(
                ip=dev.get("ip", ""),
                port=dev.get("port", 80),
                name=dev.get("name", "Unknown"),
                manufacturer=dev.get("manufacturer", "Unknown"),
                model=dev.get("model", "Unknown"),
                firmware=dev.get("firmware"),
                onvif_url=dev.get("onvif_url", ""),
                stream_url=dev.get("stream_url"),
                profiles=dev.get("profiles", []),
                auth_required=dev.get("auth_required", False),
                resolution=dev.get("resolution"),
                already_added=already_added,
            )
        )

    return response


@router.get("/status-logs", response_model=list[CameraStatusLogResponse])
async def list_status_logs(
    camera_id: uuid.UUID | None = Query(default=None),
    limit: int = Query(default=100, le=500),
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Fetch camera online/offline status change history."""
    query = select(CameraStatusLog).order_by(CameraStatusLog.timestamp.desc()).limit(limit)
    if camera_id:
        query = query.where(CameraStatusLog.camera_id == camera_id)
    result = await db.execute(query)
    return result.scalars().all()


@router.get("")
async def list_cameras(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    allowed = await allowed_camera_ids(current_user, db)
    query = apply_camera_filter(
        select(Camera).order_by(Camera.display_order, Camera.created_at),
        allowed,
        Camera.id,
    )
    result = await db.execute(query)
    cameras = result.scalars().all()
    responses = [_camera_to_response(c) for c in cameras]
    # Content-health edges do not replace the primary stream status: a frozen
    # feed can still be connected. Surface the latest health edge alongside
    # the camera summary so the camera wall/list can show the real problem.
    camera_ids = {c.id for c in cameras}
    if camera_ids:
        logs = await db.execute(
            select(CameraStatusLog)
            .where(CameraStatusLog.camera_id.in_(camera_ids))
            .where(CameraStatusLog.status.in_(["degraded", "recovered"]))
            .order_by(CameraStatusLog.timestamp.desc())
        )
        latest: dict[uuid.UUID, CameraStatusLog] = {}
        for log in logs.scalars():
            latest.setdefault(log.camera_id, log)
        for response in responses:
            log = latest.get(response["id"])
            response["health_status"] = "degraded" if log and log.status == "degraded" else "healthy"
            response["health_reason"] = log.reason if log and log.status == "degraded" else None
    return await _attach_retry_hints(responses)


@router.get("/{camera_id}/actions")
async def camera_action_timeline(
    camera_id: uuid.UUID,
    hours: int = Query(default=24, ge=1, le=168),
    action: str | None = Query(default=None, max_length=32),
    limit: int = Query(default=500, ge=1, le=2000),
    _current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Operator-facing HAR activity timeline for a camera: merged per-person action segments
    over the last ``hours``. Empty until HAR is enabled. Guardian families use the
    delay/consent/reveal-gated /guardian endpoints instead, not this one."""
    from datetime import timedelta

    from services.perception.har_segments import camera_segments

    cam = await db.get(Camera, camera_id)
    if cam is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    items = await camera_segments(db, camera_id, since=since, action=action, limit=limit)
    return {"items": items, "count": len(items), "hours": hours}


@router.get("/{camera_id}/package-lifecycle")
async def camera_package_lifecycle(
    camera_id: uuid.UUID,
    limit: int = Query(default=10, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return camera-scoped package delivery lifecycle evidence.

    This is intentionally a camera detail surface, while notifications remain
    household-wide in the existing inbox. The ACL is checked before querying
    lifecycle rows so a restricted user cannot infer package activity from an
    otherwise empty camera page.
    """
    await _require_camera_in_scope(camera_id, current_user, db)
    rows = (
        await db.execute(
            select(PackageLifecycleRecord)
            .where(PackageLifecycleRecord.camera_id == camera_id)
            .order_by(PackageLifecycleRecord.started_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    return {
        "items": [
            {
                "id": row.id,
                "state": row.state,
                "tracking_key": row.tracking_key,
                "started_at": row.started_at,
                "last_present_at": row.last_present_at,
                "absent_checks": row.absent_checks,
                "gone_at": row.gone_at,
                "removal_kind": row.removal_kind,
                "remover_person_id": row.remover_person_id,
                "last_observation_id": row.last_observation_id,
                "evidence": row.evidence,
                "updated_at": row.updated_at,
            }
            for row in rows
        ],
        "count": len(rows),
    }


def _activity_detection_flags(person_detections: dict | None, object_detections: dict | None) -> tuple[bool, bool]:
    """Return (has_person, has_non_person_object) for an activity bucket."""
    person_detections = person_detections or {}
    object_detections = object_detections or {}
    faces = person_detections.get("faces", []) or []
    bodies = person_detections.get("bodies", []) or []
    tracks = person_detections.get("tracks", []) or []
    objects = object_detections.get("objects", []) or []
    has_person = bool(faces or bodies or tracks or any(
        str(obj.get("label", "")).lower() == "person" for obj in objects if isinstance(obj, dict)
    ))
    has_non_person_object = any(
        str(obj.get("label", "")).lower() not in {"person", "license_plate"}
        for obj in objects if isinstance(obj, dict)
    )
    return has_person, has_non_person_object


@router.get("/{camera_id}/activity-strip")
async def camera_activity_strip(
    camera_id: uuid.UUID,
    hours: float = Query(default=3.0, ge=0.5, le=48.0),
    buckets: int = Query(default=90, ge=10, le=300),
    _current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Two-channel activity strip + who-was-present for a camera's window.

    Powers the seeker under each video. Each bucket carries two independent
    0..1 levels so the UI can colour them differently:

    - ``motion``: raw movement from the motion series. Fires on anything -- a
      pet, headlights, a shadow -- so it answers "the camera saw something".
    - ``person``: observations that actually contained a person detection, so it
      answers the different question "a human was here".

    Each is normalised against its own peak in the window, because absolute
    motion scores are tiny and would render invisible. Also returns the people
    seen and the covering recordings so the UI can scrub to a moment.
    """
    from datetime import timedelta

    from shared.models import MotionSample, Observation, Recording

    await _require_camera_in_scope(camera_id, _current_user, db)

    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)
    span = (end - start).total_seconds()
    bucket_s = span / buckets

    def _idx(ts) -> int:
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        return min(buckets - 1, max(0, int((ts - start).total_seconds() / bucket_s)))

    # Only fetch the JSON fields needed for the strip.  Loading full
    # Observation entities here also loads embeddings and other large payloads
    # for a small visual summary.
    obs_rows = (
        await db.execute(
            select(Observation.started_at, Observation.person_detections, Observation.object_detections)
            .where(Observation.camera_id == camera_id)
            .where(Observation.started_at >= start)
            .order_by(Observation.started_at.asc())
        )
    ).all()

    person_counts = [0] * buckets
    object_counts = [0] * buckets
    bucket_pids: list[set[str]] = [set() for _ in range(buckets)]
    person_seen: dict[str, dict] = {}
    for started, person_detections, object_detections in obs_rows:
        if started.tzinfo is None:
            started = started.replace(tzinfo=timezone.utc)
        idx = _idx(started)
        person_detections = person_detections or {}
        object_detections = object_detections or {}
        faces = person_detections.get("faces", []) or []
        has_person, has_non_person_object = _activity_detection_flags(person_detections, object_detections)
        # A person channel means "a human was here", not "a face was
        # recognised".  The object channel is the useful movement fallback
        # when motion-series storage is disabled on a default install.
        if has_person:
            person_counts[idx] += 1
        if has_non_person_object:
            object_counts[idx] += 1
        for f in faces:
            pid = f.get("person_id")
            if not pid:
                continue
            pid = str(pid)
            bucket_pids[idx].add(pid)
            e = person_seen.setdefault(
                pid, {"id": pid, "name": f.get("person_name"), "first": started, "last": started}
            )
            e["last"] = started
            if not e.get("name"):
                e["name"] = f.get("person_name")

    # Raw movement, independent of whether anything was recognised.
    motion_rows = (
        await db.execute(
            select(MotionSample.bucket, MotionSample.score)
            .where(MotionSample.camera_id == camera_id)
            .where(MotionSample.bucket >= start)
        )
    ).all()
    motion_peaks = [0.0] * buckets
    for bucket_ts, score in motion_rows:
        i = _idx(bucket_ts)
        motion_peaks[i] = max(motion_peaks[i], float(score or 0.0))

    # MotionSample is opt-in and off by default.  Keep the API's existing
    # `motion` contract, but use detected non-person objects as the fallback
    # movement signal when there is no motion series in this window.
    if not motion_rows:
        motion_peaks = [float(count) for count in object_counts]

    peak = max(person_counts) or 1
    motion_peak = max(motion_peaks) or 1.0
    bucket_list = [
        {
            "t": (start + timedelta(seconds=bucket_s * i)).isoformat(),
            "motion": round(motion_peaks[i] / motion_peak, 3),
            "person": round(person_counts[i] / peak, 3),
            # Kept so an older client still renders something sensible.
            "activity": round(person_counts[i] / peak, 3),
            "person_ids": sorted(bucket_pids[i]),
        }
        for i in range(buckets)
    ]

    persons = [
        {
            "id": e["id"],
            "name": e["name"],
            "first_seen": e["first"].isoformat(),
            "last_seen": e["last"].isoformat(),
        }
        for e in sorted(person_seen.values(), key=lambda x: x["first"])
    ]

    rec_rows = (
        await db.execute(
            select(Recording)
            .where(Recording.camera_id == camera_id)
            .where(Recording.ended_at >= start)
            .order_by(Recording.started_at.asc())
        )
    ).scalars().all()
    recordings = [
        {
            "id": str(r.id),
            "started_at": r.started_at.isoformat(),
            "ended_at": r.ended_at.isoformat() if r.ended_at else None,
        }
        for r in rec_rows
    ]

    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "hours": hours,
        "buckets": bucket_list,
        "persons": persons,
        "recordings": recordings,
    }


@router.get("/{camera_id}/motion")
async def camera_motion_activity(
    camera_id: uuid.UUID,
    from_: datetime = Query(..., alias="from"),
    to: datetime = Query(...),
    bucket_seconds: int = Query(default=DEFAULT_BUCKET_SECONDS, ge=1, le=3600),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Bucketed motion-activity series for a camera over [from, to].

    Returns server-side-aggregated motion intensity (peak score 0..1) per
    ``bucket_seconds`` bucket, backing the timeline motion heatstrip + scrub
    (#37). Aggregation is done in SQL (services.api.motion_query); empty
    buckets are omitted and the caller treats a missing bucket as zero.
    Mirrors Frigate's optimized motion-activity endpoint (#23383)."""
    from services.api.motion_query import (
        MAX_BUCKETS,
        clamp_bucket_seconds,
        motion_buckets_query,
    )

    # Per-user camera ACL (issue #40): a restricted user gets 404 for a
    # camera outside their allowed set, exactly like the other single-camera
    # reads. Owner/admin (ALL) unaffected.
    await _require_camera_in_scope(camera_id, current_user, db)

    cam = await db.get(Camera, camera_id)
    if cam is None:
        raise HTTPException(status_code=404, detail="Camera not found")

    if to <= from_:
        raise HTTPException(status_code=422, detail="`to` must be after `from`")

    bucket_seconds = clamp_bucket_seconds(bucket_seconds)

    # Reject windows that would produce an unbounded series. The UI requests a
    # bucket width sized to the zoom level, so this only trips on abuse.
    span_seconds = (to - from_).total_seconds()
    if span_seconds / bucket_seconds > MAX_BUCKETS:
        raise HTTPException(
            status_code=422,
            detail=(
                f"window too large for bucket_seconds={bucket_seconds}: "
                f"would exceed {MAX_BUCKETS} buckets. widen bucket_seconds "
                "or narrow the window."
            ),
        )

    result = await db.execute(
        motion_buckets_query(camera_id, from_, to, bucket_seconds)
    )
    buckets = [
        {
            "t": row.bucket_start.isoformat(),
            "intensity": float(row.intensity),
            "samples": int(row.samples),
        }
        for row in result.all()
    ]
    return {
        "camera_id": str(camera_id),
        "from": from_.isoformat(),
        "to": to.isoformat(),
        "bucket_seconds": bucket_seconds,
        "buckets": buckets,
        "count": len(buckets),
    }


# Hard cap on the motion-review window (seconds). The series is per-second, so a
# huge window would scan an unbounded number of rows; the UI scrubs a bounded
# range, so this only trips on abuse. 7 days matches the default
# motion_series_retention_days, the most history that can exist anyway.
MOTION_REVIEW_MAX_WINDOW_SECONDS = 7 * 24 * 3600


@router.get("/{camera_id}/motion/review-items")
async def camera_motion_review_items(
    camera_id: uuid.UUID,
    from_: datetime = Query(..., alias="from"),
    to: datetime = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Motion-only review items for a camera over [from, to] (#37).

    Returns contiguous spans of *significant* motion (from the per-camera 1s
    motion series, ``motion_samples``) that have NO detected object/Observation
    (or Event) overlapping them. These catch activity the object detector
    missed, complementing the Detections feed.

    Computed on the fly from ``motion_samples`` + existing observations/events;
    nothing new is stored. Span shape (threshold / min-duration / merge-gap) is
    fixed by the documented constants in services.api.motion_review.

    Gating: the motion series only populates when ``motion_series_enabled`` is
    on, so when the flag is off (default) or the table is empty there are simply
    no rows and this degrades to ``{"items": [], "count": 0}`` rather than
    erroring. A camera flagged ``exclude_from_review`` is hidden from this review
    surface (empty list), exactly like the timeline/observations feeds. The
    per-user camera ACL (issue #40) still 404s a camera outside the caller's set.
    """
    from services.api.motion_review import (
        MAX_REVIEW_SPANS,
        MERGE_GAP_SECONDS,
        MIN_SPAN_SECONDS,
        MOTION_REVIEW_THRESHOLD,
        build_motion_only_spans,
        motion_seconds_query,
        overlapping_events_query,
        overlapping_observations_query,
    )

    # Per-user camera ACL (issue #40): a restricted user gets 404 for a camera
    # outside their allowed set, exactly like the other single-camera reads.
    await _require_camera_in_scope(camera_id, current_user, db)

    cam = await db.get(Camera, camera_id)
    if cam is None:
        raise HTTPException(status_code=404, detail="Camera not found")

    if to <= from_:
        raise HTTPException(status_code=422, detail="`to` must be after `from`")

    span_seconds = (to - from_).total_seconds()
    if span_seconds > MOTION_REVIEW_MAX_WINDOW_SECONDS:
        raise HTTPException(
            status_code=422,
            detail=(
                "window too large: motion review supports at most "
                f"{MOTION_REVIEW_MAX_WINDOW_SECONDS} seconds; narrow the window."
            ),
        )

    empty = {
        "camera_id": str(camera_id),
        "from": from_.isoformat(),
        "to": to.isoformat(),
        "threshold": MOTION_REVIEW_THRESHOLD,
        "min_span_seconds": MIN_SPAN_SECONDS,
        "merge_gap_seconds": MERGE_GAP_SECONDS,
        "items": [],
        "count": 0,
    }

    # Hidden from the review feed: keep recording, but never surface here. Same
    # rule the timeline/observations endpoints apply. Degrade to empty, not 404,
    # so the caller can still draw the (empty) motion-review lane.
    if cam.exclude_from_review:
        return empty

    motion_rows = [
        (row.bucket, float(row.score))
        for row in (
            await db.execute(
                motion_seconds_query(camera_id, from_, to, MOTION_REVIEW_THRESHOLD)
            )
        ).all()
    ]
    if not motion_rows:
        # Flag off / empty series / no significant motion: empty, never error.
        return empty

    obs_rows = [
        (row.started_at, row.ended_at)
        for row in (
            await db.execute(overlapping_observations_query(camera_id, from_, to))
        ).all()
    ]
    event_instants = [
        row.fired_at
        for row in (
            await db.execute(overlapping_events_query(camera_id, from_, to))
        ).all()
    ]

    spans = build_motion_only_spans(
        motion_rows,
        obs_rows,
        event_instants,
        merge_gap_seconds=MERGE_GAP_SECONDS,
        min_span_seconds=MIN_SPAN_SECONDS,
        max_spans=MAX_REVIEW_SPANS,
    )

    items = [
        {
            "start": s.start.isoformat(),
            "end": s.end.isoformat(),
            "duration_seconds": s.duration_seconds,
            "peak_intensity": s.peak,
            "samples": s.samples,
        }
        for s in spans
    ]
    return {
        "camera_id": str(camera_id),
        "from": from_.isoformat(),
        "to": to.isoformat(),
        "threshold": MOTION_REVIEW_THRESHOLD,
        "min_span_seconds": MIN_SPAN_SECONDS,
        "merge_gap_seconds": MERGE_GAP_SECONDS,
        "items": items,
        "count": len(items),
    }


@router.post("", status_code=201)
async def create_camera(
    body: CameraCreate,
    request: Request = None,
    _current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    _require_claimed_for_remote_camera_write(_current_user, request)
    payload = body.model_dump()
    # Credentials are sealed at rest (see shared/camera_secrets).
    payload["password"] = seal(payload.get("password"))
    payload["auth_token"] = seal(payload.get("auth_token"))
    # New cameras land at the end of the ordering.
    max_result = await db.execute(select(Camera.display_order))
    orders = [o for (o,) in max_result.all()]
    payload["display_order"] = (max(orders) + 1) if orders else 0
    camera = Camera(**payload)
    db.add(camera)
    await db.commit()
    await db.refresh(camera)
    # Register a MediaMTX path so ingestion pulls from the mux instead of
    # the camera directly. Handles USB push bridges, RTSP/HLS pull-source
    # registration, and no-ops for non-mux types. Best-effort. the camera
    # manager's periodic sync will retry on failure.
    try:
        from services.ingestion.mediamtx_mux import mux_manager
        await mux_manager.ensure(camera)
    except Exception:
        logger.warning(
            "MediaMTX mux registration failed for camera %s; "
            "periodic sync will retry", camera.id, exc_info=True,
        )
    return _camera_to_response(camera)


# Fallback demo feed when NURBY_DEMO_VIDEO_URL is unset. A long (116s)
# static street-corner clip so the out-of-box camera reads as real CCTV
# and the VLM narration has an actual scene arc. Single source of truth:
# the setup checklist imports this to detect a demo-only install.
# (Pexels free license; mirror to nurby.ai/demo/ and flip this if we
# want first-party hosting.)
DEMO_VIDEO_FALLBACK_URL = (
    "https://videos.pexels.com/video-files/4791196/4791196-hd_1920_1080_30fps.mp4"
)


def resolve_demo_video_url() -> str:
    import os

    return os.environ.get("NURBY_DEMO_VIDEO_URL", DEMO_VIDEO_FALLBACK_URL)


def _redact_import(parsed: dict) -> dict:
    """Never echo camera passwords back to the browser."""
    for cam in parsed["cameras"]:
        payload = cam.get("payload")
        if payload and "password" in payload:
            cam["payload"] = {k: v for k, v in payload.items() if k != "password"}
            cam["payload"]["has_password"] = True
    return parsed


class FrigateImportRequest(BaseModel):
    config: str
    # Values for ``{FRIGATE_*}`` placeholders, which live in Frigate's
    # container environment and cannot be read from the config itself.
    secrets: dict[str, str] = {}
    apply: bool = False
    # Camera keys (as in the Frigate config) to import. Omit for all.
    only: list[str] | None = None


@router.post("/import/frigate")
async def import_frigate_cameras(
    body: FrigateImportRequest,
    request: Request = None,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Preview, then import, the cameras in a pasted Frigate ``config.yml``.

    With ``apply`` false this only reports what would come across. With
    ``apply`` true it creates each selected camera that translated cleanly,
    skipping any that already exist (same name or same stream address).
    """
    from services.api.frigate_import import FrigateImportError, parse_frigate_config

    try:
        parsed = parse_frigate_config(body.config, body.secrets)
    except FrigateImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    existing = (await db.execute(select(Camera.name, Camera.stream_url))).all()
    names = {(n or "").strip().lower() for n, _ in existing}
    urls = {u for _, u in existing if u}

    for cam in parsed["cameras"]:
        payload = cam["payload"]
        cam["already_exists"] = bool(
            payload
            and (
                payload["name"].strip().lower() in names
                or payload["stream_url"] in urls
            )
        )
        cam["created"] = False

    if not body.apply:
        return _redact_import(parsed)

    selected = set(body.only) if body.only is not None else None
    for cam in parsed["cameras"]:
        if selected is not None and cam["key"] not in selected:
            continue
        if not cam["ok"] or cam["missing_secrets"] or cam["already_exists"]:
            continue
        try:
            create = CameraCreate(**cam["payload"])
        except Exception as exc:  # validation: leave the camera reported, not created
            cam["ok"] = False
            cam["problem"] = f"Nurby rejected this camera's settings: {exc}"
            continue
        created = await create_camera(create, request, current_user, db)
        cam["created"] = True
        cam["camera_id"] = str(created["id"])
    parsed["created"] = sum(1 for c in parsed["cameras"] if c["created"])
    return _redact_import(parsed)


@router.post("/demo", status_code=201)
async def create_demo_camera(request: Request = None, _current_user: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    """Create a ready-to-use demo camera that streams looping sample
    footage, so a new user can try Nurby without owning a camera. The
    source URL is configurable via NURBY_DEMO_VIDEO_URL."""
    _require_claimed_for_remote_camera_write(_current_user, request)
    demo_url = resolve_demo_video_url()
    # Idempotent. If a demo camera already exists (magic run twice, or the
    # dashboard demo button clicked again), reuse it instead of stacking
    # duplicate rows.
    existing = await db.execute(
        select(Camera).where(
            Camera.stream_type == "file", Camera.stream_url == demo_url
        )
    )
    found = existing.scalars().first()
    if found is not None:
        return _camera_to_response(found)

    max_result = await db.execute(select(Camera.display_order))
    orders = [o for (o,) in max_result.all()]
    camera = Camera(
        name="Demo Camera",
        stream_url=demo_url,
        stream_type="file",
        location_label="Demo footage",
        scene_mode="outdoor",
        detect_objects=True,
        detect_faces=True,
        # The demo is a first-run recording source, but it must be bounded so
        # repeatedly looping footage cannot fill the installation volume.
        # recording_mode is what ingestion honors; recording_enabled is kept
        # true for older clients that still inspect that field.
        recording_enabled=True,
        recording_mode="always",
        retention_mode="time",
        retention_days=1,
        display_order=(max(orders) + 1) if orders else 0,
    )
    db.add(camera)
    await db.commit()
    await db.refresh(camera)
    try:
        from services.ingestion.mediamtx_mux import mux_manager
        await mux_manager.ensure(camera)
    except Exception:
        logger.warning(
            "MediaMTX mux registration failed for camera %s; "
            "periodic sync will retry", camera.id, exc_info=True,
        )
    return _camera_to_response(camera)


@router.post("/reorder", status_code=200)
async def reorder_cameras(
    items: list[CameraReorderItem],
    _current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Persist a new ordering for the camera sidebar. Items that are not
    passed keep their existing display_order."""
    if not items:
        return {"updated": 0}
    id_to_order = {str(i.id): i.display_order for i in items}
    result = await db.execute(select(Camera).where(Camera.id.in_(list(id_to_order.keys()))))
    cams = result.scalars().all()
    for c in cams:
        c.display_order = id_to_order[str(c.id)]
    await db.commit()
    return {"updated": len(cams)}


# ---------------------------------------------------------------------------
# Test connection endpoint (must be before /{camera_id} catch-all)
# ---------------------------------------------------------------------------


class TestConnectionRequest(BaseModel):
    stream_url: str
    stream_type: str = "rtsp"
    username: str | None = None
    password: str | None = None
    auth_token: str | None = None


def _probe_failure(probe: dict) -> dict:
    """Convert a camera_probe result into a test-connection error response."""
    code = probe.get("error_code", "unknown")
    return {
        "ok": False,
        "error_code": code,
        "error": probe.get("detail") or "Connection failed",
        "hint": ERROR_HINTS.get(code),
    }


def _decode_failure(stream_type: str, message: str) -> dict:
    """Failure after the network pre-probe succeeded: the server answered
    but ffmpeg could not open or read the stream."""
    code = "decode" if stream_type != "usb" else "unknown"
    return {
        "ok": False,
        "error_code": code,
        "error": message,
        "hint": ERROR_HINTS.get(code),
    }


def _test_stream_connection(url: str, stream_type: str) -> dict:
    """Probe a camera stream. Runs in thread pool. Returns status dict."""
    import cv2

    if stream_type == "usb":
        try:
            source = int(url)
        except ValueError:
            source = url
    elif stream_type == "hls":
        cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
        if not cap.isOpened():
            return _decode_failure(stream_type, "Failed to open HLS stream")
        ret, _ = cap.read()
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = cap.get(cv2.CAP_PROP_FPS) or 0
        cap.release()
        if not ret:
            return _decode_failure(stream_type, "Connected but failed to read frame")
        return {"ok": True, "width": w, "height": h, "fps": round(fps, 1)}
    else:
        source = url

    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        return _decode_failure(
            stream_type, "Server answered but the video stream could not be opened."
        )
    ret, _ = cap.read()
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 0
    cap.release()
    if not ret:
        return _decode_failure(stream_type, "Connected but failed to read frame")
    return {"ok": True, "width": w, "height": h, "fps": round(fps, 1)}


@router.post("/test-connection")
async def test_camera_connection(
    body: TestConnectionRequest,
    _current_user: User = Depends(get_current_user),
):
    """Test camera connectivity before creating. Returns resolution and FPS on success."""
    from services.ingestion.stream import build_auth_url

    # Build authed URL
    if body.stream_type == "http_snapshot":
        # Snapshot streams use httpx, not OpenCV
        import httpx
        headers = {}
        auth = None
        if body.auth_token:
            headers["Authorization"] = f"Bearer {body.auth_token}"
        elif body.username:
            auth = httpx.BasicAuth(body.username, body.password or "")
        try:
            async with httpx.AsyncClient(timeout=10, auth=auth, headers=headers) as client:
                resp = await client.get(body.stream_url)
                resp.raise_for_status()
                img_array = np.frombuffer(resp.content, dtype=np.uint8)
                frame = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
                if frame is None:
                    return {
                        "ok": False,
                        "error_code": "decode",
                        "error": "Got response but could not decode as image",
                        "hint": ERROR_HINTS["decode"],
                    }
                h, w = frame.shape[:2]
                return {"ok": True, "width": w, "height": h, "fps": round(1.0 / 2.0, 1)}
        except httpx.TimeoutException:
            return {
                "ok": False,
                "error_code": "timeout",
                "error": "Connection timed out after 10 seconds",
                "hint": ERROR_HINTS["timeout"],
            }
        except httpx.ConnectError as exc:
            code = "dns" if "resolve" in str(exc).lower() or "name" in str(exc).lower() else "refused"
            return {
                "ok": False,
                "error_code": code,
                "error": str(exc),
                "hint": ERROR_HINTS.get(code),
            }
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            code = "auth" if status in (401, 407) else "not_found" if status == 404 else "http_error"
            return {
                "ok": False,
                "error_code": code,
                "error": f"HTTP {status}",
                "hint": ERROR_HINTS.get(code),
            }
        except Exception as exc:
            return {"ok": False, "error_code": "unknown", "error": str(exc), "hint": None}

    url = build_auth_url(body.stream_url, body.username, body.password)
    if body.auth_token and body.stream_type in ("http_mjpeg", "hls"):
        separator = "&" if "?" in url else "?"
        url = f"{url}{separator}token={body.auth_token}"

    loop = asyncio.get_running_loop()

    # Cheap network pre-probes so failures are classified before the
    # heavyweight ffmpeg open collapses everything into one vague error.
    auth_suspect = False
    if body.stream_type in ("rtsp", "hls", "http_mjpeg"):
        host, port = parse_target(body.stream_url)
        if host:
            tcp = await loop.run_in_executor(_device_probe_pool, probe_tcp, host, port)
            if not tcp.get("ok"):
                return _probe_failure(tcp)
            if body.stream_type == "rtsp":
                describe = await loop.run_in_executor(
                    _device_probe_pool,
                    probe_rtsp_describe,
                    url,
                    body.username,
                    body.password,
                )
                if not describe.get("ok"):
                    # A Digest-only camera answers 401 to our Basic attempt even
                    # with valid credentials, so when credentials were provided
                    # we still let ffmpeg (which speaks Digest) try below.
                    if describe.get("error_code") != "auth" or not body.username:
                        return _probe_failure(describe)
                    auth_suspect = True

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(_device_probe_pool, _test_stream_connection, url, body.stream_type),
            timeout=15.0,
        )
        if not result.get("ok") and auth_suspect:
            # ffmpeg (which speaks Digest) also failed: credentials are the
            # most likely culprit, not the codec.
            result["error_code"] = "auth"
            result["error"] = "The camera rejected the credentials."
            result["hint"] = ERROR_HINTS["auth"]
        return result
    except asyncio.TimeoutError:
        return {
            "ok": False,
            "error_code": "timeout",
            "error": "Connection timed out after 15 seconds",
            "hint": ERROR_HINTS["timeout"],
        }


# ---------------------------------------------------------------------------
# PTZ control endpoints (must be registered before /{camera_id} catch-all)
# ---------------------------------------------------------------------------


class PTZMoveRequest(BaseModel):
    pan: float = 0.0
    tilt: float = 0.0
    zoom: float = 0.0


class PTZGotoRequest(BaseModel):
    preset_token: str


class PTZPresetResponse(BaseModel):
    token: str
    name: str


def _extract_ip_port(stream_url: str) -> tuple[str, int]:
    """Pull the host and port from a camera stream URL."""
    parsed = urlparse(stream_url)
    ip = parsed.hostname or ""
    port = parsed.port or 80
    return ip, port


def _ptz_connection(camera: Camera) -> tuple[str, int, str]:
    """Resolve the stored ONVIF endpoint and profile for a camera."""
    ip, stream_port = _extract_ip_port(camera.stream_url)
    return ip, camera.onvif_port or stream_port, camera.ptz_profile_token or "Profile_1"


async def _get_camera_for_ptz(
    camera_id: uuid.UUID, current_user: User, db: AsyncSession
) -> Camera:
    """Load an in-scope camera and verify it supports PTZ (RTSP only)."""
    await _require_camera_in_scope(camera_id, current_user, db)
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    if camera.stream_type != "rtsp":
        raise HTTPException(status_code=400, detail="PTZ is only supported for RTSP cameras")
    if not camera.ptz_supported:
        raise HTTPException(status_code=409, detail="PTZ has not been detected for this camera")
    return camera


@router.post("/{camera_id}/ptz/detect")
async def detect_ptz(
    camera_id: uuid.UUID,
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Probe common ONVIF ports with a read-only GetStatus call."""
    camera = await _get_camera_for_ptz_unchecked(camera_id, _current_user, db)
    ip, stream_port = _extract_ip_port(camera.stream_url)
    candidates = []
    for port in (camera.onvif_port, 80, 8000, 8080, stream_port):
        if port and port not in candidates:
            candidates.append(port)
    password = unseal(camera.password) if camera.password else None
    for port in candidates:
        for profile in (camera.ptz_profile_token or "Profile_1", "Profile_1"):
            if await ptz_probe(ip, port, camera.username, password, profile):
                camera.ptz_supported = True
                camera.onvif_port = port
                camera.ptz_profile_token = profile
                await db.commit()
                return {"ptz_supported": True, "onvif_port": port, "ptz_profile_token": profile}
    camera.ptz_supported = False
    await db.commit()
    return {"ptz_supported": False, "onvif_port": None, "ptz_profile_token": camera.ptz_profile_token}


async def _get_camera_for_ptz_unchecked(
    camera_id: uuid.UUID, current_user: User, db: AsyncSession
) -> Camera:
    await _require_camera_in_scope(camera_id, current_user, db)
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    if camera.stream_type != "rtsp":
        raise HTTPException(status_code=400, detail="PTZ is only supported for RTSP cameras")
    return camera


@router.post("/{camera_id}/ptz/move")
async def ptz_move(
    camera_id: uuid.UUID,
    body: PTZMoveRequest,
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Start continuous PTZ movement on a camera."""
    camera = await _get_camera_for_ptz(camera_id, _current_user, db)
    ip, port, profile_token = _ptz_connection(camera)

    ok = await ptz_continuous_move(
        ip=ip,
        port=port,
        username=camera.username,
        password=unseal(camera.password),
        profile_token=profile_token,
        pan_speed=body.pan,
        tilt_speed=body.tilt,
        zoom_speed=body.zoom,
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Camera did not accept the PTZ move command")
    return {"status": "moving"}


@router.post("/{camera_id}/ptz/stop")
async def ptz_stop_movement(
    camera_id: uuid.UUID,
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Stop all PTZ movement on a camera."""
    camera = await _get_camera_for_ptz(camera_id, _current_user, db)
    ip, port, profile_token = _ptz_connection(camera)

    ok = await ptz_stop(
        ip=ip,
        port=port,
        username=camera.username,
        password=unseal(camera.password),
        profile_token=profile_token,
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Camera did not accept the PTZ stop command")
    return {"status": "stopped"}


@router.get("/{camera_id}/ptz/presets", response_model=list[PTZPresetResponse])
async def ptz_list_presets(
    camera_id: uuid.UUID,
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """List saved PTZ presets for a camera."""
    camera = await _get_camera_for_ptz(camera_id, _current_user, db)
    ip, port, profile_token = _ptz_connection(camera)

    presets = await ptz_get_presets(
        ip=ip,
        port=port,
        username=camera.username,
        password=unseal(camera.password),
        profile_token=profile_token,
    )
    return presets


@router.post("/{camera_id}/ptz/goto")
async def ptz_goto(
    camera_id: uuid.UUID,
    body: PTZGotoRequest,
    _current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Move the camera to a saved preset position."""
    camera = await _get_camera_for_ptz(camera_id, _current_user, db)
    ip, port, profile_token = _ptz_connection(camera)

    ok = await ptz_goto_preset(
        ip=ip,
        port=port,
        username=camera.username,
        password=unseal(camera.password),
        profile_token=profile_token,
        preset_token=body.preset_token,
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Camera did not accept the PTZ goto command")
    return {"status": "moving_to_preset"}


@router.get("/{camera_id}")
async def get_camera(
    camera_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _require_camera_in_scope(camera_id, current_user, db)
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    # Include latest status reason from status log
    latest_log = await db.execute(
        select(CameraStatusLog)
        .where(CameraStatusLog.camera_id == camera_id)
        .order_by(CameraStatusLog.timestamp.desc())
        .limit(1)
    )
    log_entry = latest_log.scalar_one_or_none()
    resp = _camera_to_response(camera)
    resp["status_reason"] = log_entry.reason if log_entry else None
    await _attach_retry_hints([resp])
    return resp


@router.patch("/{camera_id}")
async def update_camera(
    camera_id: uuid.UUID,
    body: CameraUpdate,
    _current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")

    updates = body.model_dump(exclude_unset=True)

    # Track if stream-affecting fields changed. Credentials compare against
    # the unsealed stored value, then are sealed before persisting.
    stream_fields = {"stream_url", "stream_type", "username", "password", "auth_token", "snapshot_interval"}
    stream_changed = any(
        field in updates
        and (
            unseal(getattr(camera, field)) != value
            if field in ("password", "auth_token")
            else getattr(camera, field) != value
        )
        for field, value in updates.items()
        if field in stream_fields
    )
    for cred in ("password", "auth_token"):
        if cred in updates:
            updates[cred] = seal(updates[cred])

    # Per-camera storage (issue #251): the profile must exist, and moving
    # a camera between roots takes effect on the next segment, so restart
    # the worker like any stream-affecting change.
    storage_changed = False
    if "storage_profile_id" in updates:
        new_profile_id = updates["storage_profile_id"]
        if new_profile_id is not None:
            from shared.models import StorageProfile

            if await db.get(StorageProfile, new_profile_id) is None:
                raise HTTPException(status_code=400, detail="Storage profile not found")
        storage_changed = getattr(camera, "storage_profile_id", None) != new_profile_id

    for field, value in updates.items():
        setattr(camera, field, value)

    await db.commit()
    await db.refresh(camera)

    if storage_changed:
        from shared.storage_paths import invalidate as invalidate_storage_cache

        invalidate_storage_cache()

    # Signal stream restart if connection params changed
    if stream_changed or storage_changed:
        try:
            import redis.asyncio as aioredis
            r = aioredis.from_url(settings.redis_url)
            await r.setex(f"{RESTART_KEY_PREFIX}{camera_id}", 30, "1")
            await r.aclose()
        except Exception:
            pass  # best-effort signal

    return _camera_to_response(camera)


# --- Browser webcam frame upload -----------------------------------------
#
# For stream_type == "webcam", the browser (same machine, same browser
# session as the dashboard) captures the local camera via getUserMedia and
# POSTs a JPEG here on a short interval. No MediaMTX, no RTSP, no ingestion
# worker. This route is the sole entry point.
#
# Latest frame is cached in Redis under a small per-camera key so the
# dashboard can read it back as a preview. Every frame is also pushed onto
# the same instance-namespaced motion Redis stream the ingestion service uses, so the
# perception pipeline (VLM, YOLO, rules) treats webcam frames identically
# to any other source.

WEBCAM_FRAME_KEY_PREFIX = "nurby:webcam_frame:"
WEBCAM_FRAME_TTL = 15  # seconds. tile goes "offline" if publisher stops

# Rate-limit motion stream emission per camera. Frames keep arriving at 1 Hz
# for the live preview, but we only hand one off to perception every N
# seconds so observations / VLM calls stay meaningful. Cadence comes from
# Camera.snapshot_interval so users can tune it per camera. If the camera
# still has the model default (2s), we bump to 10s for webcams.
WEBCAM_MOTION_COOLDOWN_KEY = "nurby:webcam_motion_cooldown:"
WEBCAM_MOTION_COOLDOWN_DEFAULT_S = 10


def _webcam_motion_cooldown(camera: Camera) -> int:
    """Seconds between motion-stream emissions for a webcam."""
    interval = float(getattr(camera, "snapshot_interval", 0) or 0)
    # Treat the generic 2.0 model default as "unset" for webcams.
    if interval <= 2.0:
        return WEBCAM_MOTION_COOLDOWN_DEFAULT_S
    return max(int(round(interval)), 2)

MOTION_STREAM_KEY = motion_stream_key()
MOTION_STREAM_MAXLEN = 1000

# Fast lane for live detection overlay. Every frame goes here. YOLO-only
# consumer runs inline and caches detections for the dashboard overlay.
LIVE_MOTION_STREAM_KEY = live_motion_stream_key()
LIVE_MOTION_STREAM_MAXLEN = 50
LIVE_DET_CACHE_PREFIX = "nurby:live_det:"


@router.post("/{camera_id}/frame", status_code=204)
async def upload_webcam_frame(
    camera_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Accept a single JPEG frame from the browser webcam publisher.

    Body is the raw JPEG bytes. Content-Type should be image/jpeg.
    """
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    if camera.stream_type != "webcam":
        raise HTTPException(status_code=400, detail="Camera is not a webcam")

    body = await request.body()
    if not body or len(body) < 64:
        raise HTTPException(status_code=400, detail="Empty or tiny frame")
    if len(body) > 4 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Frame too large")

    # Decode once to confirm it's a valid JPEG and read dimensions. We
    # don't need the pixel array beyond that. Cheap sanity check.
    arr = np.frombuffer(body, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode frame")
    height, width = img.shape[:2]

    # Update camera dimensions once if they changed.
    if camera.width != width or camera.height != height:
        camera.width = width
        camera.height = height

    # Flip status to live/recording if we weren't already.
    desired_status = (
        "recording"
        if (camera.recording_enabled and getattr(camera, "recording_mode", "always") == "always")
        else "live"
    )
    if camera.status != desired_status:
        previous = camera.status
        camera.status = desired_status
        db.add(
            CameraStatusLog(
                camera_id=camera_id,
                status=desired_status,
                previous_status=previous,
                reason="webcam frame received",
            )
        )
    await db.commit()

    # Stash to Redis. latest frame cache + motion stream entry.
    try:
        import redis.asyncio as aioredis
        r = aioredis.from_url(settings.redis_url)
        try:
            await r.set(
                f"{WEBCAM_FRAME_KEY_PREFIX}{camera_id}",
                body,
                ex=WEBCAM_FRAME_TTL,
            )
            # Fast lane. every frame, no cadence gate. Small stream.
            await r.xadd(
                LIVE_MOTION_STREAM_KEY,
                {
                    "camera_id": str(camera_id),
                    "frame": body,
                },
                maxlen=LIVE_MOTION_STREAM_MAXLEN,
                approximate=True,
            )

            cooldown_key = f"{WEBCAM_MOTION_COOLDOWN_KEY}{camera_id}"
            # SET NX with TTL acts as a per-camera rate gate. If the key
            # already exists we skip this frame for perception but keep
            # the cached preview fresh.
            gate_ok = await r.set(
                cooldown_key, "1", nx=True, ex=_webcam_motion_cooldown(camera)
            )
            if gate_ok:
                await r.xadd(
                    MOTION_STREAM_KEY,
                    {
                        "camera_id": str(camera_id),
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                        "motion_score": "1.0",
                        "frame": body,
                    },
                    maxlen=MOTION_STREAM_MAXLEN,
                    approximate=True,
                )
        finally:
            await r.aclose()
    except Exception:
        logger.exception("failed to publish webcam frame for %s", camera_id)

    return None


@router.get("/{camera_id}/frame")
async def latest_webcam_frame(
    camera_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return the last JPEG frame uploaded for this webcam.

    Used as a fallback preview. The dashboard usually renders the live
    MediaStream directly in the browser tab that owns the camera, but
    other tabs/devices can poll this endpoint.
    """
    from fastapi.responses import Response

    await _require_camera_in_scope(camera_id, current_user, db)
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    if camera.stream_type != "webcam":
        raise HTTPException(status_code=400, detail="Camera is not a webcam")

    try:
        import redis.asyncio as aioredis
        r = aioredis.from_url(settings.redis_url)
        try:
            data = await r.get(f"{WEBCAM_FRAME_KEY_PREFIX}{camera_id}")
        finally:
            await r.aclose()
    except Exception:
        data = None

    if not data:
        raise HTTPException(status_code=404, detail="No recent frame")
    return Response(content=data, media_type="image/jpeg")


@router.get("/{camera_id}/live-detections")
async def live_detections(
    camera_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return the latest cached fast-lane YOLO detections for overlay.

    The live detector writes a fresh entry per frame with a short TTL,
    so callers polling a few times a second see near-realtime boxes
    that track movement between full observation cadences.
    """
    import json as _json

    import redis.asyncio as aioredis

    await _require_camera_in_scope(camera_id, current_user, db)

    try:
        r = aioredis.from_url(settings.redis_url)
        try:
            data = await r.get(f"{LIVE_DET_CACHE_PREFIX}{camera_id}")
        finally:
            await r.aclose()
    except Exception:
        data = None

    if not data:
        return {"camera_id": str(camera_id), "detections": [], "width": 0, "height": 0}
    try:
        return _json.loads(data)
    except Exception:
        return {"camera_id": str(camera_id), "detections": [], "width": 0, "height": 0}


@router.delete("/{camera_id}", status_code=204)
async def delete_camera(
    camera_id: uuid.UUID,
    _current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    camera = await db.get(Camera, camera_id)
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    await db.delete(camera)
    await db.commit()
    try:
        from services.ingestion.mediamtx_mux import mux_manager
        await mux_manager.remove(camera_id)
    except Exception:
        pass
