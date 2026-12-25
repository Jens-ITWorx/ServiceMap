from fastapi.testclient import TestClient

from app import main
from app.store import Store


def test_preview_preserves_inventory_and_validates_graph(tmp_path, monkeypatch):
    store = Store(str(tmp_path / "preview.db"))
    monkeypatch.setattr(main, "store", store)
    client = TestClient(main.app)
    service = {"name": "DB", "kind": "tcp", "host": "127.0.0.1", "port": 9}
    assert client.post("/api/v1/services", json=service).status_code == 201
    before = store.list_services()
    payload = {"format": "yaml", "mode": "merge", "content": """version: 1
services:
  - name: API
    kind: tcp
    host: localhost
    port: 80
    depends_on: [DB]
"""}
    result = client.post("/api/v1/config/preview", json=payload)
    assert result.status_code == 200, result.text
    assert result.json()["created"] == ["API"]
    assert result.json()["graph"]["API"] == ["DB"]
    payload["mode"] = "replace"
    assert client.post("/api/v1/config/preview", json=payload).status_code == 422
    payload["content"] = "version: 1\nservices: []"
    assert client.post("/api/v1/config/preview", json=payload).json()["deleted"] == ["DB"]
    assert store.list_services() == before
