import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app


@pytest.fixture(autouse=True)
def _reset_overrides():
    yield
    app.dependency_overrides.clear()


def make_client(key: str = "secret") -> TestClient:
    app.dependency_overrides[get_settings] = lambda: Settings(internal_api_key=key)
    return TestClient(app)


def test_health_is_public():
    res = make_client().get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert res.json()["service"] == "medicore-ai-service"


def test_ping_requires_key():
    assert make_client().get("/internal/ping").status_code == 401


def test_ping_rejects_wrong_key():
    res = make_client().get("/internal/ping", headers={"X-Internal-Key": "nope"})
    assert res.status_code == 401


def test_ping_accepts_right_key():
    res = make_client().get("/internal/ping", headers={"X-Internal-Key": "secret"})
    assert res.status_code == 200


def test_unconfigured_key_fails_closed():
    res = make_client(key="").get("/internal/ping", headers={"X-Internal-Key": ""})
    assert res.status_code == 503
