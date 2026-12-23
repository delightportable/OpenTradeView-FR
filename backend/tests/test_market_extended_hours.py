"""Tests unitaires d'adaptation temps réel de la heatmap du marché et des quatre indices : nocturne / pré-ouverture / post-clôture (ETH)."""

from __future__ import annotations

import pytest

from app.models import HeatmapItemModel
from app.providers import market_map as mm_mod
from app.providers.market_map import _parse_tv_row, apply_overnight_heatmap_overlay, fetch_market_overview


def _sample_tv_row() -> dict:
    return {
        "d": [
            "NVDA", "NVIDIA Corp",
            127.53, 1.56, 1.96, 3.1e12, 5e7, 6.3e9, "Electronic Technology", "Semiconductors",
            3.2, 8.1, 15.0, 22.0, 45.0, 38.0,
            131.0, 2.72, 3.47,   # premarket_close, premarket_change, premarket_change_abs
            126.1, -1.12, -1.43, # postmarket_close, postmarket_change, postmarket_change_abs
        ]
    }


def test_parse_tv_row_extended_sessions():
    """Vérifie qu'en mode ETH les champs pre/post écrivent correctement le prix de clôture normal et la variation ; le mode RTH conserve le prix de séance."""
    row = _sample_tv_row()

    pre_item = _parse_tv_row(row, session="pre", session_mode="eth")
    assert pre_item is not None
    assert pre_item.price == 131.0
    assert pre_item.change_percent == 2.72
    assert pre_item.prev_close == 127.53

    post_item = _parse_tv_row(row, session="post", session_mode="eth")
    assert post_item is not None
    assert post_item.price == 126.1
    assert post_item.change_percent == -1.12
    assert post_item.prev_close == 127.53

    rth_item = _parse_tv_row(row, session="pre", session_mode="rth")
    assert rth_item is not None
    assert rth_item.price == 127.53
    assert rth_item.change_percent == 1.56


def test_apply_overnight_heatmap_overlay():
    """Vérifie qu'en session nocturne les derniers prix BOATS / Robinhood sont superposés aux nœuds de la heatmap du marché."""
    items = [
        HeatmapItemModel(symbol="NVDA", name="NVIDIA", sector="Technology", price=127.53, prev_close=125.57, change_percent=1.56, market_cap=3.1e12),
        HeatmapItemModel(symbol="AAPL", name="Apple", sector="Technology", price=338.65, prev_close=341.43, change_percent=-0.81, market_cap=5.0e12),
        HeatmapItemModel(symbol="MSFT", name="Microsoft", sector="Technology", price=440.0, prev_close=441.0, change_percent=-0.23, market_cap=3.2e12),
    ]
    overnight_entries = {
        "NVDA": {"price": 130.08, "prev_close": 127.53},
    }
    rh_quotes = {
        "AAPL": {"last_trade_price": 338.65, "last_extended_hours_trade_price": 342.0365},
    }
    updated = apply_overnight_heatmap_overlay(items, overnight_entries, rh_quotes)
    assert updated == 2
    assert items[0].price == 130.08
    assert items[0].change_percent == 2.0
    assert items[1].price == 342.0365
    assert items[1].change_percent == 1.0
    # MSFT sans données nocturnes : conserver le prix d'origine
    assert items[2].price == 440.0
    assert items[2].change_percent == -0.23


@pytest.mark.asyncio
async def test_fetch_market_overview_overnight_uses_futures(monkeypatch):
    """Vérifie qu'en nocturne US + mode ETH, les cartes d'indices tirent ES=F/NQ=F/YM=F/RTY=F et marquent les futures nocturnes."""
    requested_urls: list[str] = []

    class _Resp:
        def __init__(self, payload: dict) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    class _FakeHttp:
        async def get(self, url, params=None, headers=None, timeout=8.0):
            requested_urls.append(url)
            base_px = 7160.0 if "ES=F" in url else (26450.0 if "NQ=F" in url else (49400.0 if "YM=F" in url else 2680.0))
            return _Resp(
                {
                    "chart": {
                        "result": [
                            {
                                "meta": {"regularMarketPrice": base_px + 12.0, "chartPreviousClose": base_px, "regularMarketTime": 1797257000},
                                "timestamp": [1797255200, 1797256100, 1797257000],
                                "indicators": {
                                    "quote": [
                                        {
                                            "open": [base_px, base_px + 4.0, base_px + 8.0],
                                            "high": [base_px + 5.0, base_px + 9.0, base_px + 14.0],
                                            "low": [base_px - 2.0, base_px + 2.0, base_px + 6.0],
                                            "close": [base_px + 4.0, base_px + 8.0, base_px + 12.0],
                                            "volume": [100, 150, 200],
                                        }
                                    ]
                                },
                            }
                        ]
                    }
                }
            )

        async def post(self, url, json=None, headers=None, timeout=8.0):
            return _Resp({"totalCount": 1000, "data": []})

    monkeypatch.setattr(mm_mod, "get_http_client", lambda: _FakeHttp())
    monkeypatch.setattr(mm_mod, "classify_us_equity_session", lambda _ts: ("overnight", "2026-12-14"))

    res = await fetch_market_overview(session_mode="eth")
    assert res.session == "overnight"
    assert res.session_label == "Nocturne"
    assert res.session_mode == "eth"
    assert any("ES=F" in u for u in requested_urls)
    assert any("NQ=F" in u for u in requested_urls)
    assert res.indices[0].symbol == "^GSPC"
    assert res.indices[0].chart_symbol == "ES=F"
    assert res.indices[0].session_badge == "Futures nocturnes"


@pytest.mark.asyncio
@pytest.mark.parametrize("session_name", ["pre", "post", "overnight"])
async def test_fetch_tv_market_map_eth_overlays_robinhood_live(monkeypatch, session_name):
    """Vérifie qu'en mode ETH, pre/post/overnight utilisent les cotations temps réel Robinhood pour écraser les données TV retardées, avec le prix de clôture officiel comme base."""
    rh_calls: list[list[str]] = []

    class _Resp:
        def __init__(self, payload: dict) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    class _FakeHttp:
        async def post(self, url, json=None, headers=None, timeout=10.0):
            return _Resp({"data": [_sample_tv_row()]})

    async def _fake_rh_batch(symbols: list[str], chunk_size: int = 100):
        rh_calls.append(list(symbols))
        return {
            "NVDA": {
                "last_trade_price": 127.00,  # Simuler un prix Robinhood de séance légèrement divergent
                "last_extended_hours_trade_price": 133.9065,
            }
        }

    monkeypatch.setattr(mm_mod, "get_http_client", lambda: _FakeHttp())
    monkeypatch.setattr(mm_mod, "classify_us_equity_session", lambda _ts: (session_name, "2026-12-15"))
    monkeypatch.setattr(mm_mod, "fetch_robinhood_quotes_batch", _fake_rh_batch)

    _name, items, eff_session, _label = await mm_mod.fetch_tv_market_map("sp500", session_mode="eth")
    assert eff_session == session_name
    assert rh_calls == [["NVDA"]]
    assert items[0].price == 133.9065
    # La variation doit être calculée sur la base de la clôture officielle TradingView 127,53 : (133,9065 - 127,53) / 127,53 = 5,0 %
    assert items[0].prev_close == 127.53
    assert items[0].change_percent == 5.0


@pytest.mark.asyncio
async def test_fetch_tv_market_map_rth_skips_robinhood_overlay(monkeypatch):
    """Vérifier que le mode RTH ne déclenche pas le remplacement étendu Robinhood."""
    called = False

    class _Resp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"data": [_sample_tv_row()]}

    class _FakeHttp:
        async def post(self, url, json=None, headers=None, timeout=10.0):
            return _Resp()

    async def _fake_rh_batch(symbols: list[str], chunk_size: int = 100):
        nonlocal called
        called = True
        return {}

    monkeypatch.setattr(mm_mod, "get_http_client", lambda: _FakeHttp())
    monkeypatch.setattr(mm_mod, "classify_us_equity_session", lambda _ts: ("pre", "2026-12-15"))
    monkeypatch.setattr(mm_mod, "fetch_robinhood_quotes_batch", _fake_rh_batch)

    _name, items, eff_session, _label = await mm_mod.fetch_tv_market_map("sp500", session_mode="rth")
    assert eff_session == "regular"
    assert not called
    assert items[0].price == 127.53
    assert items[0].change_percent == 1.56
