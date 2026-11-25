"""내 주식 위험도 — 현대 포트폴리오 이론(마코위츠)으로 본 보유 종목 위험.

사고팔 비중을 권하지 않는다. 지금 조합의 위험 숫자와, 같은 종목으로 만들 수 있는 위험·수익의 범위(효율적 투자선)
위에서 '지금 내 위치'만 보여 준다.

데이터
- 일별 수익률: KRX 날짜별 전 종목 시세(data/krx_daily.db)의 등락률. 액면분할 등이 반영된 값이라 종가로 직접 계산하지 않는다.
  요청마다 큰 원본을 읽지 않도록 최근 3년치를 한 번만 작은 파일(data/returns_3y.npz)로 만들어 두고,
  원본에 새 날짜가 생겼을 때만 다시 만든다.
- 코스피: 본 DB market_daily.kospi_close (베타 계산)
- 무위험 수익률: 국고채 3년 금리 (bond_daily.ktb3, 샤프 지수)

계산 (연 단위, 거래일 252일)
- 기대수익 μ = 일평균 수익률 × 252, 위험 σ = 일 표준편차 × √252, 공분산 Σ = 일 공분산 × 252
- 내 비중 w = 종목별 평가금액(수량 × 지금 가격) ÷ 전체
- 포트폴리오 위험 σp = √(wᵀΣw), 분산 효과 = 1 − σp ÷ Σ wᵢσᵢ
- 베타 = Cov(내 수익률, 코스피) ÷ Var(코스피), 최근 1년 최대 낙폭, 하루 VaR(95%, 과거 수익률 하위 5%)
- 허핀달 지수 HHI = Σ wᵢ², 유효 종목 수 = 1 ÷ HHI
- 효율적 투자선: 공매도 없이(비중 0 이상, 합 1) min wᵀΣw − λ μᵀw 를 λ를 바꿔 가며 푼다(단체 위 사영 경사 하강).
  λ = 0이 최소분산 포트폴리오, 그중 (μ − 무위험) ÷ σ 가 가장 큰 점이 샤프 지수 최대 포트폴리오.
- 함께 움직이는 묶음: 최근 1년 일별 수익률 상관계수 0.7 이상인 종목끼리 이어 묶는다.
"""
import os
import threading
import time
from datetime import date, timedelta

import numpy as np
import pandas as pd
from sqlalchemy import text

from .db import ROOT
from .db import engine as db

NPZ = ROOT / "data" / "returns_3y.npz"
YEARS = 3
MIN_DAYS = 120  # 이보다 짧게 거래된 종목은 투자선 계산에서 뺀다
CORR_LINK = 0.7
_mem = {"key": None, "data": None}
_lock = threading.Lock()


# ---------------------------------------------------------------- 수익률 자료

def _raw_engine():
    from .krx_daily import RAW
    return RAW


def _raw_last_date():
    with _raw_engine().connect() as c:
        return c.execute(text("select max(date) from raw")).scalar()


def build_returns(log=print):
    """최근 3년 일별 등락률을 (날짜 × 종목) 행렬로 저장한다. 원본을 날짜 범위로 한 번만 읽는다."""
    last = _raw_last_date()
    start = (date.fromisoformat(last) - timedelta(days=365 * YEARS + 10)).isoformat()
    t = time.time()
    df = pd.read_sql(text("select date, code, rate from raw where date >= :a and close > 0"), _raw_engine(), params={"a": start})
    wide = df.pivot(index="date", columns="code", values="rate").sort_index()
    np.savez_compressed(NPZ, dates=wide.index.values.astype(str), codes=wide.columns.values.astype(str),
                        rate=wide.values.astype(np.float32), last=last)
    log(f"수익률 행렬 {wide.shape[0]}일 × {wide.shape[1]}종목, {time.time() - t:.1f}초 → {NPZ.name}")


def returns():
    """일별 수익률 DataFrame(소수, 날짜 × 종목). 파일이 없거나 원본보다 오래됐으면 다시 만든다."""
    with _lock:
        last = _raw_last_date()
        if not NPZ.exists() or str(np.load(NPZ)["last"]) != last:
            build_returns()
        key = (os.path.getmtime(NPZ), last)
        if _mem["key"] != key:
            z = np.load(NPZ)
            _mem["data"] = pd.DataFrame(z["rate"] / 100.0, index=pd.to_datetime(z["dates"]), columns=z["codes"])
            _mem["key"] = key
        return _mem["data"]


def _kospi():
    m = pd.read_sql("select date, kospi_close from market_daily", db, parse_dates=["date"]).set_index("date")
    return m["kospi_close"].pct_change()


def _risk_free():
    try:
        v = pd.read_sql("select ktb3 from bond_daily order by date desc limit 1", db)["ktb3"].iloc[0]
        return float(v) / 100
    except Exception:
        return 0.03


# ---------------------------------------------------------------- 최적화 (공매도 없음)

def _project_simplex(v):
    """v를 {w ≥ 0, Σw = 1} 위의 가장 가까운 점으로."""
    u = np.sort(v)[::-1]
    css = np.cumsum(u)
    k = np.nonzero(u * np.arange(1, len(v) + 1) > (css - 1))[0][-1]
    theta = (css[k] - 1) / (k + 1)
    return np.maximum(v - theta, 0)


def _solve(cov, mu, lam, w0=None, iters=3000):
    """min wᵀΣw − λ μᵀw (공매도 없음)."""
    n = len(mu)
    w = np.full(n, 1 / n) if w0 is None else w0.copy()
    step = 1 / (2 * np.linalg.eigvalsh(cov).max() + 1e-12)
    for _ in range(iters):
        nw = _project_simplex(w - step * (2 * cov @ w - lam * mu))
        if np.abs(nw - w).max() < 1e-9:
            return nw
        w = nw
    return w


def frontier(cov, mu, rf, points=24):
    """효율적 투자선 점들과 최소분산·샤프 최대 포트폴리오."""
    stat = lambda w: (float(np.sqrt(w @ cov @ w)), float(mu @ w))  # noqa: E731
    w_min = _solve(cov, mu, 0.0)
    s_min, r_min = stat(w_min)
    # λ 범위: 0(최소분산) → 수익이 가장 큰 종목 하나에 몰릴 때까지
    lam_hi = 4 * np.linalg.eigvalsh(cov).max() / max(1e-6, mu.max() - mu.min()) + 1e-6
    pts, w = [], w_min
    for lam in np.concatenate([[0], np.geomspace(lam_hi / 2000, lam_hi * 4, points - 1)]):
        w = _solve(cov, mu, lam, w)
        s, r_ = stat(w)
        if not pts or r_ > pts[-1]["ret"] + 1e-5:
            pts.append({"risk": s, "ret": r_, "w": w})
    best = max(pts, key=lambda p: (p["ret"] - rf) / p["risk"] if p["risk"] > 0 else -1e9)
    return pts, {"risk": s_min, "ret": r_min, "w": w_min}, best


# ---------------------------------------------------------------- 함께 움직이는 묶음

def corr_groups(corr, weights):
    """상관계수 CORR_LINK 이상인 종목끼리 잇고, 이어진 묶음(2종목 이상)을 비중 큰 순으로."""
    codes = list(corr.index)
    parent = {c: c for c in codes}

    def find(c):
        while parent[c] != c:
            parent[c] = parent[parent[c]]
            c = parent[c]
        return c
    for i, a in enumerate(codes):
        for b in codes[i + 1:]:
            if corr.loc[a, b] >= CORR_LINK:
                parent[find(a)] = find(b)
    groups = {}
    for c in codes:
        groups.setdefault(find(c), []).append(c)
    out = [{"codes": g, "share": float(sum(weights[c] for c in g))} for g in groups.values() if len(g) >= 2]
    return sorted(out, key=lambda g: -g["share"])


# ---------------------------------------------------------------- 내 포트폴리오

def analyze(values, names):
    """values: {종목코드: 평가금액(원)}, names: {코드: 이름}. 사고팔 비중은 내지 않는다."""
    R = returns()
    have = [c for c in values if c in R.columns]
    missing = [c for c in values if c not in R.columns]
    one_year = R.index[-1] - timedelta(days=365)
    sub = R[have]
    enough = [c for c in have if sub[c].notna().sum() >= MIN_DAYS]
    short = [c for c in have if c not in enough]
    out = {"asof": R.index[-1].strftime("%Y-%m-%d"), "window_years": YEARS,
           "excluded": [{"code": c, "name": names.get(c, c), "why": "거래 기록이 짧음" if c in short else "시세 자료 없음"}
                        for c in short + missing]}
    if not enough:
        return {**out, "ok": False}
    sub = sub[enough]
    total = sum(values[c] for c in enough)
    w = np.array([values[c] / total for c in enough])
    wd = dict(zip(enough, w))

    mu_d, cov_d = sub.mean(), sub.cov(min_periods=MIN_DAYS // 2)  # 짝마다 겹치는 날로
    cov_d = cov_d.fillna(0)
    mu, cov = mu_d.values * 252, cov_d.values * 252
    sig = np.sqrt(np.diag(cov))
    rf = _risk_free()

    # 내 포트폴리오 일별 수익률 (비중을 매일 그대로 유지한다고 보고, 그날 거래가 없는 종목은 빼고 다시 나눈다)
    vals = sub.values
    mask = ~np.isnan(vals)
    wt = np.where(mask, w, 0)
    wt = wt / np.where(wt.sum(axis=1, keepdims=True) > 0, wt.sum(axis=1, keepdims=True), 1)
    rp = pd.Series(np.nansum(np.nan_to_num(vals) * wt, axis=1), index=sub.index)
    rp = rp[mask.any(axis=1)]
    last1 = rp[rp.index >= one_year]
    k = _kospi().reindex(last1.index)
    both = pd.DataFrame({"p": last1, "k": k}).dropna()
    beta = float(both["p"].cov(both["k"]) / both["k"].var()) if len(both) > 60 else None
    curve = (1 + last1).cumprod()
    mdd = float((curve / curve.cummax() - 1).min())
    # 과거 재현: 지난 1년 지금 비중을 매일 그대로 유지했다면 (코스피와 비교). 앞날 예측이 아니다.
    kc = (1 + _kospi().reindex(last1.index).fillna(0)).cumprod()
    step = max(1, len(curve) // 60)
    replay = {"dates": [d.strftime("%Y-%m-%d") for d in curve.index[::step]] + [curve.index[-1].strftime("%Y-%m-%d")],
              "mine": [round(float(v - 1) * 100, 2) for v in curve.iloc[::step]] + [round(float(curve.iloc[-1] - 1) * 100, 2)],
              "kospi": [round(float(v - 1) * 100, 2) for v in kc.iloc[::step]] + [round(float(kc.iloc[-1] - 1) * 100, 2)],
              "mine_pct": round(float(curve.iloc[-1] - 1) * 100, 1), "kospi_pct": round(float(kc.iloc[-1] - 1) * 100, 1),
              "kospi_mdd": round(float((kc / kc.cummax() - 1).min()) * 100, 1)}
    var95 = float(-np.quantile(last1, 0.05)) if len(last1) > 60 else None

    s_p = float(np.sqrt(w @ cov @ w))
    r_p = float(mu @ w)
    hhi = float((w ** 2).sum())
    out.update({
        "ok": True, "count": len(enough), "risk_free": rf,
        "me": {"risk": s_p, "ret": r_p, "sharpe": (r_p - rf) / s_p if s_p > 0 else None},
        "metrics": {
            "vol": s_p, "beta": beta, "mdd_1y": mdd, "var95_1d": var95,
            "var95_1d_won": var95 * total if var95 is not None else None,
            "hhi": hhi, "effective_n": 1 / hhi,
            "diversification": 1 - s_p / float(w @ sig) if w @ sig > 0 else 0.0,
        },
        "replay": replay,
        "stocks": [{"code": c, "name": names.get(c, c), "weight": float(wd[c]), "risk": float(sig[i]), "ret": float(mu[i])}
                   for i, c in enumerate(enough)],
    })
    corr = sub[sub.index >= one_year].corr(min_periods=60).fillna(0)
    out["groups"] = [{**g, "names": [names.get(c, c) for c in g["codes"]]} for g in corr_groups(corr, wd)]

    if len(enough) >= 2:
        pts, mv, best = frontier(cov, mu, rf)
        out["frontier"] = [{"risk": p["risk"], "ret": p["ret"]} for p in pts]
        # 최적 비중은 내보내지 않는다(권유가 되지 않도록). 위치와 위험 배수만.
        out["min_var"] = {"risk": mv["risk"], "ret": mv["ret"]}
        out["max_sharpe"] = {"risk": best["risk"], "ret": best["ret"],
                             "sharpe": (best["ret"] - rf) / best["risk"] if best["risk"] > 0 else None}
        out["risk_vs_min"] = s_p / mv["risk"] if mv["risk"] > 0 else None
        # 같은 위험에서 투자선이 주는 기대수익과의 차이 (투자선 아래로 얼마나 떨어져 있는지)
        fr = pd.DataFrame(pts)
        on = float(np.interp(s_p, fr["risk"], fr["ret"])) if s_p >= fr["risk"].min() else None
        out["gap_at_same_risk"] = (on - r_p) if on is not None else None
    return out


if __name__ == "__main__":
    build_returns()
