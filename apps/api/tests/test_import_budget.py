from uuid import uuid4

from fastapi.testclient import TestClient

from mystery_atlas_api.config import get_settings
from mystery_atlas_api.database import SessionLocal
from mystery_atlas_api.main import app
from mystery_atlas_api.models import BookImport
from mystery_atlas_api.routers import imports


def test_unaffordable_book_is_quoted_and_blocked_before_network(monkeypatch):
    with TestClient(app) as client:
        assert (
            client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"budget-{uuid4().hex}@example.com",
                    "display_name": "测试读者",
                    "password": "test-only-password-2026",
                },
            ).status_code
            == 201
        )

        def upload(text):
            created = client.post(
                "/api/v1/imports", files={"file": ("预算.txt", text.encode(), "text/plain")}
            )
            assert created.status_code == 202
            return created.json()["id"]

        normal = upload("第一章 试读\n这是简短的第一章。\n第二章 结局\n这是结局。")
        settings = get_settings()
        monkeypatch.setattr(settings, "ai_base_url", "https://opencode.ai/zen/v1")
        monkeypatch.setattr(settings, "ai_reading_model", "deepseek-v4.1-flash")
        called = []
        monkeypatch.setattr(imports, "suggest_book_metadata", lambda *_: called.append(1))
        long = upload("第一章 长篇\n" + "夜里钟响了。\n" * 100000)
        records = {item["id"]: item for item in client.get("/api/v1/imports").json()}
        assert records[normal]["analysis_estimate"]["points"] < 3000
        assert records[long]["analysis_estimate"]["points"] > 3000
        assert records[long]["status"] == "completed"
        assert not called
        assert (
            client.post(
                f"/api/v1/imports/{long}/finalize",
                json={"visibility": "private", "rights_confirmed": False},
            ).status_code
            == 402
        )
        with SessionLocal.begin() as session:
            book = session.get(BookImport, normal)
            book.chapters = [{"text": "新" * 1_000_000}]
        refused = client.post(
            f"/api/v1/imports/{normal}/finalize",
            json={"visibility": "private", "rights_confirmed": False},
        )
        assert refused.status_code == 402 and "还差" in refused.json()["detail"]
        with SessionLocal() as session:
            assert session.get(BookImport, normal).edition_id is None
            assert session.get(BookImport, long).edition_id is None
