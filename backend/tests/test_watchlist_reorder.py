"""Tests unitaires de regroupement par groupes de watchlist et de persistance du tri manuel."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


def test_watchlist_custom_group_category_and_reorder_persistence(tmp_path: Path):
    db_file = str(tmp_path / "watchlist_reorder.db")
    app = create_app(db_path=db_file, enable_background_tasks=False)

    with TestClient(app) as client:
        # 1. Créer un groupe personnalisé et y ajouter un actif sans préciser category
        grp_resp = client.post("/api/watchlist/groups", json={"name": "Mon groupe de watchlist"})
        assert grp_resp.status_code == 200
        grp_id = grp_resp.json()["id"]

        add1 = client.post(
            "/api/watchlist",
            json={"symbol": "RKLB", "name": "Rocket Lab", "category": "Watchlist", "group_id": grp_id},
        )
        assert add1.status_code == 200
        assert add1.json()["category"] == "Mon groupe de watchlist"
        assert add1.json()["group_id"] == grp_id

        add2 = client.post(
            "/api/watchlist",
            json={"symbol": "PLTR", "name": "Palantir", "category": "Watchlist", "group_id": grp_id},
        )
        assert add2.status_code == 200
        assert add2.json()["category"] == "Mon groupe de watchlist"

        # 2. Inverser l'ordre de toute la watchlist (PLTR en premier, RKLB en second)
        all_items = client.get("/api/watchlist").json()
        symbols = [item["symbol"] for item in all_items if item["symbol"] not in {"PLTR", "RKLB"}]
        reordered = ["PLTR", "RKLB", *symbols]

        put_resp = client.put("/api/watchlist/reorder", json={"symbols": reordered})
        assert put_resp.status_code == 200
        assert put_resp.json()["updated"] == len(reordered)

        # 3. Retirer à nouveau pour vérifier l'ordre persisté
        after_items = client.get("/api/watchlist").json()
        assert [item["symbol"] for item in after_items] == reordered
        assert after_items[0]["sort_order"] == 0
        assert after_items[1]["sort_order"] == 1

        # 4. Déplacer un actif du groupe par défaut vers le groupe personnalisé ; vérifier que category est synchronisée sur le nom du groupe
        patch_resp = client.patch("/api/watchlist/AAPL", json={"group_id": grp_id})
        assert patch_resp.status_code == 200
        assert patch_resp.json()["group_id"] == grp_id
        assert patch_resp.json()["category"] == "Mon groupe de watchlist"
