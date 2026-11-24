"""현대 포트폴리오 이론 계산 테스트."""
import numpy as np
import pandas as pd
import pytest

from backend import portfolio as P


def test_project_simplex_properties():
    rng = np.random.default_rng(0)
    for _ in range(50):
        w = P._project_simplex(rng.normal(size=6) * 3)
        assert w.min() >= 0 and w.sum() == pytest.approx(1)


def test_min_variance_two_assets_matches_formula():
    """상관 없는 두 자산의 최소분산 비중 = σ2² / (σ1² + σ2²)."""
    cov = np.diag([0.04, 0.16])
    w = P._solve(cov, np.array([0.1, 0.2]), 0.0)
    assert w[0] == pytest.approx(0.16 / 0.20, abs=1e-4)


def test_no_short_selling_even_with_bad_asset():
    cov = np.array([[0.04, 0.0], [0.0, 0.09]])
    w = P._solve(cov, np.array([0.2, -0.5]), lam=10)
    assert w.min() >= 0 and w[0] > 0.99


def test_frontier_is_monotonic_and_min_var_lowest():
    cov = np.array([[0.04, 0.01, 0.0], [0.01, 0.09, 0.02], [0.0, 0.02, 0.16]])
    mu = np.array([0.05, 0.10, 0.15])
    pts, mv, best = P.frontier(cov, mu, rf=0.03)
    rets = [p["ret"] for p in pts]
    risks = [p["risk"] for p in pts]
    assert rets == sorted(rets)
    assert mv["risk"] <= min(risks) + 1e-9
    sharpe = lambda p: (p["ret"] - 0.03) / p["risk"]  # noqa: E731
    assert sharpe(best) >= max(sharpe(p) for p in pts) - 1e-12


def test_diversification_lowers_risk():
    """상관이 낮은 두 자산을 반반 섞으면 위험이 각각보다 작다."""
    cov = np.array([[0.04, 0.0], [0.0, 0.04]])
    w = np.array([0.5, 0.5])
    assert np.sqrt(w @ cov @ w) < 0.2


def test_corr_groups_links_only_strong_pairs():
    corr = pd.DataFrame([[1, 0.8, 0.1], [0.8, 1, 0.2], [0.1, 0.2, 1]], index=list("abc"), columns=list("abc"))
    g = P.corr_groups(corr, {"a": 0.5, "b": 0.3, "c": 0.2})
    assert len(g) == 1 and set(g[0]["codes"]) == {"a", "b"} and g[0]["share"] == pytest.approx(0.8)


def test_corr_groups_chain():
    """a-b, b-c가 각각 강하면 a·b·c가 한 묶음 (a-c가 약해도)."""
    corr = pd.DataFrame([[1, 0.9, 0.3], [0.9, 1, 0.75], [0.3, 0.75, 1]], index=list("abc"), columns=list("abc"))
    g = P.corr_groups(corr, {"a": 0.2, "b": 0.3, "c": 0.5})
    assert set(g[0]["codes"]) == {"a", "b", "c"}
