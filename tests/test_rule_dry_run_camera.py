import uuid

from services.api.routes.rules import _first_scoped_camera, _synthesize_observation_for_trigger


def test_scoped_camera_comes_from_camera_ids():
    a, b = uuid.uuid4(), uuid.uuid4()
    assert _first_scoped_camera({"camera_ids": [str(a), str(b)]}) == a


def test_scoped_camera_falls_back_to_single_camera_id():
    a = uuid.uuid4()
    assert _first_scoped_camera({"camera_id": str(a)}) == a


def test_unscoped_or_garbage_gives_none():
    assert _first_scoped_camera(None) is None
    assert _first_scoped_camera({}) is None
    assert _first_scoped_camera({"camera_ids": ["not-a-uuid"]}) is None


def test_synthetic_event_uses_the_scoped_camera_so_the_filter_passes():
    cam = uuid.uuid4()
    obs = _synthesize_observation_for_trigger({"type": "object_detected", "label": "person"}, _first_scoped_camera({"camera_ids": [str(cam)]}))
    assert obs["camera_id"] == str(cam)
