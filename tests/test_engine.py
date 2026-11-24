"""분위기 점수·검증·투자매력도 계산 엔진 테스트 (네트워크·DB 없이)."""
import numpy as np
import pandas as pd
import pytest

from backend import engine as E


@pytest.mark.parametrize("score,band", [(0, "극단적 공포"), (19.9, "극단적 공포"), (20, "공포"), (45, "중립"),
                                        (60, "탐욕"), (80, "극단적 탐욕"), (100, "극단적 탐욕")])
def test_band_of_boundaries(score, band):
    assert E.band_of(score) == band


def test_trailing_pct_uses_no_future_values():
    """뒤에 아무리 큰 값이 와도 앞 날짜의 백분위는 바뀌지 않아야 한다 (미래 정보 누설 금지)."""
    rng = np.random.default_rng(0)
    v = rng.normal(size=400)
    a = E.trailing_pct(v)
    v2 = v.copy()
    v2[300:] += 100
    b = E.trailing_pct(v2)
    assert np.allclose(a[:300], b[:300], equal_nan=True)


def test_trailing_pct_range_and_warmup():
    v = np.arange(300, dtype=float)
    p = E.trailing_pct(v, win=252, minp=120)
    assert np.isnan(p[:119]).all()          # 표본이 모자라면 비움
    assert np.nanmax(p) <= 100 and np.nanmin(p) >= 0
    assert p[-1] == pytest.approx(100)      # 계속 오르면 최고 백분위


def test_trailing_z_is_bounded_and_no_lookahead():
    rng = np.random.default_rng(1)
    v = rng.normal(size=900)
    z = E.trailing_z(v)
    ok = z[~np.isnan(z)]
    assert ok.min() >= 0 and ok.max() <= 100
    v2 = v.copy()
    v2[800:] -= 50
    assert np.allclose(z[:800], E.trailing_z(v2)[:800], equal_nan=True)


def test_scores_from_flips_fear_direction():
    """변동성처럼 '높을수록 공포'인 지표는 100에서 뺀다."""
    idx = pd.date_range("2020-01-01", periods=300)
    raw = pd.DataFrame({k: np.arange(300, dtype=float) for k, *_ in E.SIGNALS}, index=idx)
    s = E.scores_from(raw, E.SIGNALS)
    assert s["momentum"].iloc[-1] == pytest.approx(100)
    assert s["volatility"].iloc[-1] == pytest.approx(0)


def test_concurrent_validity_signs():
    """낙폭이 깊을수록 점수도 낮게 만든 가짜 점수 → 낙폭과의 상관은 양수."""
    idx = pd.bdate_range("2018-01-01", periods=600)
    kospi = pd.Series(2000 + 300 * np.sin(np.arange(600) / 40), index=idx)
    dd = kospi / kospi.rolling(252, min_periods=60).max() - 1
    score = (dd.fillna(0) * 100 + 50).clip(0, 100)
    r = E.concurrent_validity(score, kospi)
    assert r["corr_drawdown"] > 0.9


def test_event_check_hit_rules():
    idx = pd.bdate_range("2020-03-01", periods=40)
    score = pd.Series(50.0, index=idx)
    score[pd.Timestamp("2020-03-19")] = 10
    out = E.event_check(score, events=[("코로나", "2020-03-19", "fear"), ("가짜 랠리", "2020-03-20", "greed")])
    assert out[0]["hit"] is True and out[0]["band"] == "극단적 공포"
    assert out[1]["hit"] is False   # 탐욕(60 이상)이 없었으므로


@pytest.mark.parametrize("score,grade", [(95, "A+"), (90, "A+"), (85, "A"), (70, "B+"), (65, "B"),
                                         (50, "C+"), (45, "C"), (30, "C-"), (5, "D")])
def test_grade_cuts(score, grade):
    assert E.grade_of(score) == grade


def test_rank_missing_is_middle():
    r = E._rank(pd.Series([1.0, 2.0, np.nan, 4.0]))
    assert r.iloc[2] == 50 and r.iloc[3] == 100
