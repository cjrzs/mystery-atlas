from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from mystery_atlas_analyzer import points
from mystery_atlas_analyzer.account_tables import PointWallet
from mystery_atlas_analyzer.book_budget import BudgetError

from mystery_atlas_api.config import get_settings
from mystery_atlas_api.database import SessionLocal, engine
from mystery_atlas_api.main import app
from mystery_atlas_api.models import User
from mystery_atlas_api.routers import points as routes
from mystery_atlas_api.security import SESSION_COOKIE, create_session_token


@pytest.fixture
def clients(monkeypatch):
    monkeypatch.setenv("MYSTERY_ATLAS_MODEL_KEY_SECRET", Fernet.generate_key().decode())
    with TestClient(app) as reader, TestClient(app) as admin:
        for client, role in ((reader, "user"), (admin, "admin")):
            with SessionLocal.begin() as db:
                u = User(
                    email=f"{uuid4()}@example.com",
                    password_hash="unused",
                    display_name="验证用户",
                    role=role,
                )
                db.add(u)
                db.flush()
                client.cookies.set(SESSION_COOKIE, create_session_token(u))
                client.reader_id = u.id
        yield reader, admin


def test_order_lifecycle_and_access(clients):
    r, a = clients
    url = "/api/v1/points"
    assert r.get(url).json()["free"] == 3000
    assert r.get(url + "/admin").status_code == 403
    assert r.post(url + "/orders", json={"cents": 1}).status_code == 422
    order = r.post(url + "/orders", json={"cents": 2990}).json()
    assert r.post(url + "/orders", json={"cents": 990}).status_code == 409
    path = url + "/admin/orders/" + order["id"] + "/"
    assert r.post(path + "issue").status_code == 403
    code = a.post(path + "issue").json()["code"]
    assert a.post(path + "issue").status_code == 409
    assert a.post(url + "/redeem", json={"code": code}).status_code == 400
    replacement = a.post(path + "replace").json()["code"]
    assert code not in a.get(url + "/admin").text
    assert r.post(url + "/redeem", json={"code": code}).status_code == 400
    with ThreadPoolExecutor(2) as pool:
        statuses = list(
            pool.map(
                lambda _: r.post(url + "/redeem", json={"code": replacement}).status_code, range(2)
            )
        )
    assert sorted(statuses) == [200, 400]
    assert a.post(path + "void").status_code == 409
    assert r.get(url).json()["paid"] == 3150
    order = r.post(url + "/orders", json={"cents": 990}).json()
    path = url + "/admin/orders/" + order["id"] + "/"
    assert a.post(path + "void").status_code == 200
    assert a.post(path + "issue").status_code == 409


def test_key_is_sealed_bound_and_never_silently_falls_back(clients, monkeypatch):
    r, a = clients
    path = "/api/v1/points"
    key = "sk-" + uuid4().hex

    def mock(url, **kw):
        assert url == "https://api.deepseek.com/models"
        assert kw["headers"]["Authorization"] == "Bearer " + key
        assert not kw["follow_redirects"]
        return httpx.Response(
            200, request=httpx.Request("GET", url), json={"data": [{"id": "deepseek-v4-pro"}]}
        )

    monkeypatch.setattr(routes.httpx, "get", mock)
    assert r.put(path + "/model", json={"model": "deepseek-v4-pro", "key": key}).status_code == 200
    assert key not in r.get(path).text
    assert a.get(path).json()["suffix"] is None
    with SessionLocal.begin() as db:
        w = points.wallet(db, r.reader_id)
        assert key not in w.secret
        token = points.reserve(db, w, "book", "超长篇", 45500, reference=uuid4().hex)
        cfg = points.resolve_model(db, token)
        assert cfg["ai_api_key"] == key and cfg["ai_truth_model"] == "deepseek-v4-pro"
    assert r.post(path + "/model/remove").status_code == 200
    with pytest.raises(BudgetError):
        points.Meter(engine, token).check()
    points.finish(engine, token)
    assert r.get(path).json()["free"] == 3000


def test_cross_month_and_quoted_cap(clients, monkeypatch):
    r, _a = clients
    owner = r.reader_id
    r.get("/api/v1/points")
    with SessionLocal.begin() as db:
        w = points.wallet(db, owner)
        w.paid = 500
        token = points.reserve(db, w, "book", "任务", 3200)
        assert (w.free, w.paid) == (0, 300)
    monkeypatch.setattr(points, "month", lambda: "209901")
    points.finish(engine, token)
    points.finish(engine, token)
    with SessionLocal.begin() as db:
        w = points.wallet(db, owner)
        assert (w.free, w.paid) == (3000, 500)
        token = points.reserve(db, w, "book", "保价任务", 15)
        points.record_call(
            db, token, {"prompt_tokens": 100000, "completion_tokens": 500, "estimated_cny": 0.2}
        )
        assert points.settle(db, token, True) == 15
        assert points.settle(db, token, True) == 0
        assert points.wallet(db, owner).free == 2985


def test_racing_reservations_and_failure_release(clients):
    reader, _ = clients
    owner = reader.reader_id
    reader.get("/api/v1/points")

    def attempt(_):
        try:
            with SessionLocal.begin() as db:
                return points.reserve(db, points.wallet(db, owner), "book", "整书", 2200)
        except BudgetError:
            return None

    with ThreadPoolExecutor(2) as pool:
        ids = list(pool.map(attempt, range(2)))
    assert ids.count(None) == 1
    with SessionLocal() as db:
        assert db.get(PointWallet, owner).free == 800
    points.finish(engine, next(i for i in ids if i))
    assert reader.get("/api/v1/points").json()["free"] == 3000


def test_email_verification_grants_once(clients, monkeypatch):
    r, _ = clients
    cfg = get_settings()
    monkeypatch.setattr(cfg, "smtp_host", "smtp.example.test")
    monkeypatch.setattr(cfg, "smtp_from", "atlas@example.test")
    collected = []

    class Mail:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            pass

        def send_message(self, m):
            collected.append(m.get_content())

    monkeypatch.setattr(routes.smtplib, "SMTP_SSL", Mail)
    url = "/api/v1/points"
    assert r.get(url).json()["free"] == 0
    assert r.post(url + "/verification").status_code == 200
    assert r.post(url + "/verification").status_code == 429
    import re

    otp = re.search(r"\d{6}", collected[0]).group()
    assert r.post(url + "/verify", json={"code": "bad"}).status_code == 400
    for _ in range(2):
        assert r.post(url + "/verify", json={"code": otp}).json()["free"] == 3000
    assert len(r.get(url).json()["entries"]) == 1


def test_personal_import_works_even_without_platform_credits(clients, monkeypatch):
    from mystery_atlas_analyzer.account_tables import PointEntry
    from sqlalchemy import select

    from mystery_atlas_api import analysis_dispatch
    from mystery_atlas_api.routers import imports

    r, _ = clients
    key = "sk-" + uuid4().hex
    calls = []
    with SessionLocal.begin() as db:
        w = points.wallet(db, r.reader_id, verified=True)
        w.free = 0
        w.personal = True
        w.secret = points.encrypt_key(r.reader_id, key)
        w.key_version = "test-version"
        w.model = "deepseek-v4-pro"

    def metadata(book, settings, *, meter):
        assert settings.ai_api_key == key
        assert settings.ai_base_url == points.OFFICIAL
        meter.check()
        return imports.fallback_metadata(book)

    monkeypatch.setattr(imports, "suggest_book_metadata", metadata)
    monkeypatch.setattr(analysis_dispatch, "_spawn_inline", calls.append)
    monkeypatch.setattr(imports, "schedule_index", lambda *_: None)
    url = "/api/v1/imports"
    content = "第一章 晨光\n" + "湖面泛起了波纹。" * 42000
    record = r.post(url, files={"file": ("湖岸.txt", content.encode(), "text/plain")}).json()
    body = {
        "visibility": "private",
        "rights_confirmed": False,
        "model_source": "personal",
        "quoted_points": 0,
    }
    final = url + "/" + record["id"] + "/finalize"
    assert r.post(final, json={**body, "model_source": "platform"}).status_code == 409
    assert r.post(final, json=body).status_code == 200
    assert r.post(final, json=body).status_code == 200
    assert len(calls) == 1
    with SessionLocal.begin() as db:
        entry = db.scalar(select(PointEntry).where(PointEntry.active == "book:" + calls[0]))
        assert entry.ceiling == 0 and entry.key_version == "test-version"
        assert points.resolve_model(db, entry.id)["ai_api_key"] == key
        points.settle(db, entry.id, True)
        assert points.wallet(db, r.reader_id).free == 0


def test_production_allows_opencode_and_skips_verification_without_smtp(clients, monkeypatch):
    from fastapi import HTTPException

    from mystery_atlas_api.analysis_budget import model_settings

    r, _ = clients
    cfg = get_settings()
    monkeypatch.setattr(cfg, "environment", "production")
    monkeypatch.setattr(cfg, "smtp_host", "")
    monkeypatch.setattr(cfg, "smtp_from", "")
    monkeypatch.setattr(cfg, "ai_base_url", "https://opencode.ai/inference/openai/v1")
    monkeypatch.setattr(cfg, "ai_reading_model", "deepseek-v4.1-flash")
    monkeypatch.setattr(cfg, "ai_truth_model", "deepseek-v4.1-flash")
    monkeypatch.setattr(cfg, "ai_api_key", "sk-opencode-test")

    wallet_info = r.get("/api/v1/points").json()
    assert wallet_info["verified"] is True
    assert wallet_info["free"] == 3000

    with SessionLocal.begin() as db:
        w = points.wallet(db, r.reader_id)
        token = points.reserve(db, w, "chat", "本书助手", 5)
        resolved = model_settings(db, token)
        assert resolved.ai_base_url == "https://opencode.ai/inference/openai/v1"
        assert resolved.ai_reading_model == "deepseek-v4.1-flash"
        monkeypatch.setattr(cfg, "ai_reading_model", "unexpected-model")
        with pytest.raises(HTTPException) as exc:
            model_settings(db, token)
        assert exc.value.status_code == 503
        points.settle(db, token, False)
