import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from mystery_atlas_api.database import SessionLocal
from mystery_atlas_api.main import app
from mystery_atlas_api.models import BookImport, User


@pytest.fixture(scope="module")
def client() -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


def test_health(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_removed_demo_work_is_not_exposed(client: TestClient) -> None:
    works = client.get("/api/v1/works")
    assert works.status_code == 200
    assert all(item["slug"] != "fog-harbor-clocktower" for item in works.json())
    assert client.get("/api/v1/works/fog-harbor-clocktower").status_code == 404
    assert client.get("/api/v1/works/fog-harbor-clocktower/graph").status_code == 404


def test_unknown_work_returns_404(client: TestClient) -> None:
    response = client.get("/api/v1/works/not-a-work")
    assert response.status_code == 404


def test_register_login_and_session_cookie(client: TestClient) -> None:
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "reader@example.com",
            "password": "strong-password-2026",
            "display_name": "测试读者",
        },
    )
    assert response.status_code == 201
    assert response.json()["role"] == "admin"
    assert response.cookies.get("mystery_atlas_session")

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == "reader@example.com"

    client.post("/api/v1/auth/logout")
    assert client.get("/api/v1/auth/me").status_code == 401

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "reader@example.com", "password": "strong-password-2026"},
    )
    assert login.status_code == 200

    preferences = {
        "font_size": 36,
        "line_height": 2.1,
        "content_width": 780,
        "theme": "dark",
    }
    updated = client.patch(
        "/api/v1/auth/reader-preferences",
        json=preferences,
    )
    assert updated.status_code == 200
    assert client.get("/api/v1/auth/reader-preferences").json() == preferences
    assert client.patch(
        "/api/v1/auth/reader-preferences", json={**preferences, "font_size": 37}
    ).status_code == 422


def test_upload_and_parse_txt(client: TestClient) -> None:
    content = (
        "书名：雾港测试\n作者：测试作者\n出版社：测试出版社\n"
        "ISBN：978-7-0000-0000-1\n标签：本格、密室\n\n"
        "第一章 雾港\n沈砚在夜里抵达钟楼。\n第二章 晚宴\n梁家众人围绕遗嘱争执。\n"
    )
    response = client.post(
        "/api/v1/imports",
        files={"file": ("雾港测试.txt", content.encode("utf-8"), "text/plain")},
    )
    assert response.status_code == 202
    import_id = response.json()["id"]

    parsed = client.get(f"/api/v1/imports/{import_id}")
    assert parsed.status_code == 200
    assert parsed.json()["status"] == "completed"
    assert parsed.json()["detected_title"] == "雾港测试"
    assert parsed.json()["detected_author"] == "测试作者"
    assert parsed.json()["publisher"] == "测试出版社"
    assert parsed.json()["isbn"] == "9787000000001"
    assert parsed.json()["detected_tags"] == ["本格", "密室"]
    assert parsed.json()["chapter_count"] == 2
    assert parsed.json()["stage"] == "awaiting_confirmation"

    finalized = client.post(
        f"/api/v1/imports/{import_id}/finalize",
        json={
            "visibility": "public",
            "rights_confirmed": True,
        },
    )
    assert finalized.status_code == 200
    assert finalized.json()["visibility"] == "public"
    assert finalized.json()["work_id"]
    assert finalized.json()["edition_id"]
    assert finalized.json()["stage"] == "ready_for_analysis"

    analysis = client.get(f"/api/v1/imports/{import_id}/analysis")
    assert analysis.status_code == 200
    assert analysis.json()["track"] == "full"
    assert analysis.json()["status"] == "waiting_configuration"
    assert analysis.json()["stage"] == "waiting_for_ai_configuration"

    duplicate_upload = client.post(
        "/api/v1/imports",
        files={"file": ("雾港重复.txt", content.encode("utf-8"), "text/plain")},
    )
    assert duplicate_upload.status_code == 202
    duplicate = client.post(
        f"/api/v1/imports/{duplicate_upload.json()['id']}/finalize",
        json={
            "visibility": "private",
            "rights_confirmed": False,
        },
    )
    assert duplicate.status_code == 409

    works = client.get("/api/v1/works")
    uploaded = next(item for item in works.json() if item["title"] == "雾港测试")
    assert uploaded["tags"] == ["本格", "密室"]
    reader = client.get(f"/api/v1/works/{uploaded['slug']}/reader")
    assert reader.status_code == 200
    assert len(reader.json()["chapters"]) == 2
    assert "text" not in reader.json()["chapters"][0]
    assert "blocks" not in reader.json()["chapters"][0]
    public_chapter = client.get(
        f"/api/v1/works/{uploaded['slug']}/reader/chapters/1"
    )
    assert public_chapter.status_code == 200
    assert "沈砚" in public_chapter.json()["text"]
    assert public_chapter.json()["blocks"] == [
        {"type": "paragraph", "text": "沈砚在夜里抵达钟楼。"}
    ]
    assert public_chapter.json()["structural_path"] == []
    assert client.get(
        f"/api/v1/works/{uploaded['slug']}/reader/chapters/999"
    ).status_code == 404

    library = client.get("/api/v1/library")
    assert library.status_code == 200
    library_item = next(item for item in library.json() if item["title"] == "雾港测试")
    assert library_item["tags"] == ["本格", "密室"]
    private_reader = client.get(
        f"/api/v1/library/{library_item['id']}/reader"
    )
    assert private_reader.status_code == 200
    assert "text" not in private_reader.json()["chapters"][0]
    assert "blocks" not in private_reader.json()["chapters"][0]
    private_chapter = client.get(
        f"/api/v1/library/{library_item['id']}/reader/chapters/1"
    )
    assert private_chapter.status_code == 200
    assert private_chapter.json() == public_chapter.json()

    feedback = client.post(
        "/api/v1/feedback",
        json={
            "work_id": finalized.json()["work_id"],
            "edition_id": finalized.json()["edition_id"],
            "entity_type": "relation",
            "chapter": 1,
            "content": "人物关系的章节位置需要修正。",
        },
    )
    assert feedback.status_code == 201
    resolved = client.patch(
        f"/api/v1/maintenance/feedback/{feedback.json()['id']}",
        json={
            "status": "resolved",
            "resolution": "已修正章节位置。",
            "change_summary": "修正人物关系首次出现章节",
        },
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"


def test_import_list_omits_full_book_content(client: TestClient) -> None:
    with SessionLocal() as session:
        user = session.scalar(select(User).where(User.email == "reader@example.com"))
        assert user is not None
        book_import = BookImport(
            user_id=user.id,
            original_name="超大章节测试.txt",
            stored_path="test://large-import",
            source_format="txt",
            size_bytes=2_000_000,
            content_hash="f" * 64,
            status="completed",
            stage="structure_review_required",
            progress=100,
            detected_title="超大章节测试",
            chapter_count=1,
            chapters=[
                {
                    "number": 1,
                    "title": "第一章",
                    "characters": 2_000_000,
                    "blocks": [
                        {"type": "paragraph", "text": "字" * 2_000_000},
                        {"type": "heading", "text": "内部标题"},
                        {"type": "paragraph", "text": "尾声"},
                    ],
                }
            ],
            structure_tree=[{"title": "第一章", "payload": "树" * 200_000}],
            structure_requires_review=True,
            preview="预览" * 100_000,
        )
        session.add(book_import)
        session.commit()
        import_id = book_import.id

    listed = client.get("/api/v1/imports")
    assert listed.status_code == 200
    listed_item = next(item for item in listed.json() if item["id"] == import_id)
    assert "chapters" not in listed_item
    assert "structure_tree" not in listed_item
    assert "preview" not in listed_item
    assert len(listed.content) < 100_000

    detail = client.get(f"/api/v1/imports/{import_id}")
    assert detail.status_code == 200
    assert detail.json()["chapters"][0]["blocks"][0]["text"].startswith("字")
    assert detail.json()["structure_tree"][0]["title"] == "第一章"
    assert detail.json()["preview"].startswith("预览")

    structure = client.get(f"/api/v1/imports/{import_id}/structure")
    assert structure.status_code == 200
    assert structure.json()["chapters"] == [
        {
            "number": 1,
            "title": "第一章",
            "structural_path": [],
            "block_count": 3,
            "headings": [{"block_index": 1, "title": "内部标题"}],
        }
    ]
    assert len(structure.content) < 10_000


def test_admin_route_requires_session() -> None:
    with TestClient(app) as anonymous:
        response = anonymous.get("/api/v1/admin/dashboard")
        assert response.status_code == 401
