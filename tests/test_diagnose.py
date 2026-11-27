"""가치 진단 · 위기 재현 · 투자매력도 과거 검증 계산 테스트 (네트워크·DB 없이)."""
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from backend import portfolio as P
from backend import validate_attract as V


def _fund():
    return pd.DataFrame({"code": ["A", "B", "C"], "per": [10, 0, 20], "pbr": [1, 2, 4],
                         "div": [3.0, 0.0, 1.0], "eps": [1000, -500, 500], "bps": [10000, 5000, 2500]})


def test_valuation_combines_earnings_yield(monkeypatch):
    """내 주식 PER = 1 ÷ Σ 비중 × (EPS ÷ 가격). 적자 종목은 음수 이익으로 더해진다."""
    monkeypatch.setattr(P, "SNAP_DB", Path("/없는/경로.db"))
    prices = {"A": 10000, "B": 10000, "C": 10000}
    v = P.valuation({"A": 50, "B": 25, "C": 25}, prices, _fund(), {}, {"per": 12})
    ep = 0.5 * 0.1 + 0.25 * -0.05 + 0.25 * 0.05
    bp = 0.5 * 1.0 + 0.25 * 0.5 + 0.25 * 0.25
    assert v["mine"]["per"] == pytest.approx(1 / ep)
    assert v["mine"]["pbr"] == pytest.approx(1 / bp)
    assert v["mine"]["roe"] == pytest.approx(ep / bp * 100)
    assert v["mine"]["div"] == pytest.approx(0.5 * 3 + 0.25 * 1)
    assert v["loss_share"] == pytest.approx(0.25)
    assert v["history"] is False and v["rich_share"] is None
    b = next(s for s in v["stocks"] if s["code"] == "B")
    assert b["loss"] and b["per"] is None


def test_valuation_reweights_when_data_missing(monkeypatch):
    monkeypatch.setattr(P, "SNAP_DB", Path("/없는/경로.db"))
    v = P.valuation({"A": 50, "Z": 50}, {"A": 10000, "Z": 5000}, _fund(), {"Z": "자료없음"})
    assert v["cover"] == pytest.approx(0.5)
    assert v["mine"]["per"] == pytest.approx(10)  # 자료 있는 A만으로 다시 나눔
    assert next(s for s in v["stocks"] if s["code"] == "Z")["ok"] is False


def test_stress_buy_and_hold_and_listing_rule(monkeypatch):
    """고점에 지금 비중으로 담아 그대로 들고 있었을 때. 그때 상장 전 종목은 빼고 다시 나눈다."""
    idx = pd.to_datetime(["2020-01-23", "2020-01-24", "2020-01-27", "2020-01-28"])
    R = pd.DataFrame({"A": [-0.1, -0.1, 0.0, 0.0], "B": [0.0, 0.0, 0.0, -0.5], "C": [np.nan] * 4}, index=idx)
    monkeypatch.setattr(P, "_stress_rates", lambda: R)
    monkeypatch.setattr(P, "stress_windows", lambda: [("시험", pd.Timestamp("2020-01-22"), pd.Timestamp("2020-01-28"), -0.3)])
    out = P.stress({"A": 40, "B": 40, "C": 20}, {"A": "가", "B": "나", "C": "다"})[0]
    assert out["ok"] and out["cover"] == pytest.approx(0.8)
    assert out["mine"] == pytest.approx(0.5 * 0.81 + 0.5 * 0.5 - 1)
    assert out["worst"]["name"] == "나" and out["excluded"] == ["다"]


def test_stress_skips_when_most_weight_not_listed(monkeypatch):
    idx = pd.to_datetime(["2020-01-23", "2020-01-24"])
    R = pd.DataFrame({"A": [-0.1, 0.0], "C": [np.nan, np.nan]}, index=idx)
    monkeypatch.setattr(P, "_stress_rates", lambda: R)
    monkeypatch.setattr(P, "stress_windows", lambda: [("시험", pd.Timestamp("2020-01-22"), pd.Timestamp("2020-01-24"), -0.1)])
    out = P.stress({"A": 30, "C": 70}, {})[0]
    assert out["ok"] is False and out["cover"] == pytest.approx(0.3)


def test_groups_split_into_quintiles_top_is_highest_score():
    score = pd.Series(range(50), dtype=float)
    fwd = score / 100  # 점수가 높을수록 수익도 높은 가짜 자료
    g = V._groups(score, fwd, 5)
    assert list(g.index) == [1, 2, 3, 4, 5]
    assert g.is_monotonic_increasing and g[5] > g[1]
    assert V._groups(score[:10], fwd[:10], 5) is None  # 너무 적으면 나누지 않음


def test_stats_and_tstat():
    m = pd.Series([0.1, -0.1, 0.1, -0.1])
    s = V._stats(m)
    assert s["mdd"] == pytest.approx(1.1 * 0.9 * 1.1 * 0.9 / 1.1 - 1)  # 고점 1.1 → 마지막 0.9801
    assert s["vol"] == pytest.approx(m.std() * np.sqrt(12))
    assert V._tstat([0.01] * 3 + [0.02] * 3) > 2
    assert V._tstat([0.0, 0.0, 0.0]) == 0.0


def test_month_ends_drops_unfinished_month():
    days = ["2024-01-30", "2024-01-31", "2024-02-28", "2024-02-29", "2024-03-04"]
    assert V.month_ends(days) == ["2024-01-31", "2024-02-29"]
