from services.api.routes.review import _sightings_text


def test_sightings_text_is_singular_for_one():
    assert _sightings_text(1) == "1 related sighting"


def test_sightings_text_is_plural_otherwise():
    assert _sightings_text(0) == "0 related sightings"
    assert _sightings_text(5) == "5 related sightings"
