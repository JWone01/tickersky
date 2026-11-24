"""기존 지수(5개 지표)와 새 지수(CNN 구조 참고 8개 지표)를 같은 기준으로 검증하고 비교한다.

    .venv/bin/python -m backend.validate_index              # 결과를 DB(index_validation)에 저장하고 요약 출력
    .venv/bin/python -m backend.validate_index --test 2025  # 한 해만 요약해 보고 끝 (가볍게 먼저 시험)
    .venv/bin/python -m backend.validate_index --no-save    # 검증만 하고 DB에 쓰지 않음

디스크를 많이 쓰므로 서버에서는 낮은 우선순위로 뒤에서 돌린다:
    nohup nice -n 19 ionice -c3 .venv/bin/python -m backend.validate_index > data/validate.log 2>&1 &

미리 정한 규칙 (결과를 보기 전에 정함 — 결과에 맞춰 고르는 과적합을 막기 위해):
1. 설계 기간(2015~2020)에서 새 지수의 두 변환 방식(252일 백분위 / 756일 z-점수) 중
   '52주 고점 대비 낙폭과의 순위 상관'이 더 높은 쪽을 고른다.
2. 검증 기간(2021~현재)에서 고른 새 지수가 기존 지수보다 낙폭 상관이 같거나 높고,
   사건 확인 적중 수가 같거나 많으면 새 지수를 홈의 점수로 쓴다. 아니면 기존 지수를 유지한다.
"""
import json

import numpy as np
import pandas as pd

from . import engine as E
from . import fx as FX
from . import krx_daily
from .db import engine as db

DESIGN = ("2015-01-01", "2020-12-31")
TEST = ("2021-01-01", None)


def load(breadth=None):
    m = pd.read_sql("select * from market_daily", db, parse_dates=["date"]).set_index("date")
    v1 = pd.read_sql("select * from index_daily", db, parse_dates=["date"]).set_index("date")["score"]
    bonds = pd.read_sql("select * from bond_daily", db, parse_dates=["date"]).set_index("date")
    foreign = pd.read_sql("select * from foreign_daily", db, parse_dates=["date"]).set_index("date")["foreign"]
    return m, v1, bonds, foreign, FX.history(), breadth if breadth is not None else krx_daily.breadth_daily()


def _split(score, kospi):
    return {"design": E.concurrent_validity(score, kospi, *DESIGN), "test": E.concurrent_validity(score, kospi, *TEST)}


def run(breadth=None):
    m, v1, bonds, foreign, fx, breadth = load(breadth)
    kospi = m["kospi_close"]
    raw2 = E.raw_v2(m, breadth, bonds, fx)
    variants = {}
    for method in ("pct", "z"):
        sc = E.scores_from(raw2, E.SIGNALS_V2, method)
        variants[method] = {"score": sc.mean(axis=1), "components": sc}

    # 1) 설계 기간에서 변환 방식 고르기
    design_corr = {k: E.concurrent_validity(v["score"], kospi, *DESIGN)["corr_drawdown"] for k, v in variants.items()}
    method = max(design_corr, key=design_corr.get)
    v2 = variants[method]["score"]

    # 2) 같은 기간끼리 비교
    common = v1.index.intersection(v2.index)
    a, b = v1.reindex(common), v2.reindex(common)
    res = {
        "period": [common[0].strftime("%Y-%m-%d"), common[-1].strftime("%Y-%m-%d")], "days": int(len(common)),
        "design_corr_by_method": design_corr, "method": method,
        "v1": {"validity": _split(a, kospi), "events": E.event_check(a), "backtest": E.backtest(_bands(a), kospi)},
        "v2": {"validity": _split(b, kospi), "events": E.event_check(b), "backtest": E.backtest(_bands(b), kospi)},
        "agreement": {
            "corr": round(float(a.corr(b)), 3),
            "same_band_pct": round(float((a.map(E.band_of) == b.map(E.band_of)).mean() * 100), 1),
            "mean_abs_diff": round(float((a - b).abs().mean()), 1),
            "today": {"v1": round(float(a.iloc[-1]), 1), "v2": round(float(b.iloc[-1]), 1)},
        },
        "components_today": {k: round(float(variants[method]["components"][k].iloc[-1]), 1)
                             for k, *_ in E.SIGNALS_V2},
        "raw_today": {k: _r(raw2[k].dropna().iloc[-1], 4) for k, *_ in E.SIGNALS_V2},
    }
    hits = lambda key: sum(e["hit"] for e in res[key]["events"])  # noqa: E731
    t1, t2 = res["v1"]["validity"]["test"]["corr_drawdown"], res["v2"]["validity"]["test"]["corr_drawdown"]
    res["adopt_v2"] = bool(t2 >= t1 and hits("v2") >= hits("v1"))
    res["hits"] = {"v1": hits("v1"), "v2": hits("v2"), "total": len(res["v1"]["events"])}

    # 3) 시장 폭 오차: 상위 약 180종목 기준(기존) vs 전 종목 기준(새)
    old_b = (m["adv"] / (m["adv"] + m["dec"]))
    new_b = (breadth["adv"] / (breadth["adv"] + breadth["dec"])).reindex(m.index)
    both = pd.DataFrame({"old": old_b, "new": new_b}).dropna()
    res["breadth_error"] = {
        "days": int(len(both)), "corr": round(float(both["old"].corr(both["new"])), 3),
        "mean_abs_diff_pctp": round(float((both["old"] - both["new"]).abs().mean() * 100), 1),
        "old_mean": round(float(both["old"].mean() * 100), 1), "new_mean": round(float(both["new"].mean() * 100), 1),
    }

    # 4) 환율 교차검증: 달러 기준 코스피, 환율과 외국인 수급
    usd = fx["USD"].reindex(m.index).ffill(limit=5)
    k_usd = kospi / usd
    r_krw, r_usd = kospi.pct_change(20), k_usd.pct_change(20)
    fx20 = usd.pct_change(20)
    f20 = foreign.reindex(m.index).rolling(20).sum()
    df = pd.DataFrame({"fx20": fx20, "f20": f20, "r_krw": r_krw, "r_usd": r_usd}).dropna()
    res["fx_check"] = {
        "days": int(len(df)),
        "corr_fx_foreign": round(E._spearman(df["fx20"], df["f20"]), 3),
        "corr_fx_kospi": round(E._spearman(df["fx20"], df["r_krw"]), 3),
        "krw_vs_usd_return_gap_avg_pctp": round(float((df["r_krw"] - df["r_usd"]).abs().mean() * 100), 2),
        "kospi_1y_krw_pct": _r((kospi.iloc[-1] / kospi.iloc[-253] - 1) * 100, 1),
        "kospi_1y_usd_pct": _r((k_usd.iloc[-1] / k_usd.iloc[-253] - 1) * 100, 1),
    }
    return res, variants[method], raw2


def _bands(s):
    return pd.DataFrame({"score": s, "band": s.map(E.band_of)})


def _r(x, n):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)


def save(res, chosen, raw2, breadth):
    comps = chosen["components"]
    long = pd.concat([pd.DataFrame({"date": comps.index, "signal": k, "raw": raw2[k].reindex(comps.index).values,
                                    "score": comps[k].values}) for k, *_ in E.SIGNALS_V2])
    idx2 = pd.DataFrame({"score": chosen["score"]})
    idx2["band"] = idx2["score"].map(E.band_of)
    with db.begin() as c:
        breadth.reset_index().to_sql("breadth_daily", c, if_exists="replace", index=False)  # 서버가 장중 계산에 쓴다
        pd.DataFrame([{"json": json.dumps(res, ensure_ascii=False)}]).to_sql("index_validation", c, if_exists="replace", index=False)
        long.to_sql("index_components_v2", c, if_exists="replace", index=False)
        idx2.reset_index().to_sql("index_daily_v2", c, if_exists="replace", index=False)


if __name__ == "__main__":
    import sys
    import time
    args = sys.argv[1:]
    t0 = time.time()
    log = lambda m: print(f"[{time.time() - t0:5.0f}s] {m}", flush=True)  # noqa: E731
    if "--test" in args:  # 한 해만 요약해 보고 끝
        y = int(args[args.index("--test") + 1])
        log(f"시험: {y}년 요약만")
        krx_daily.build_summary({y}, log=log)
        b = krx_daily.breadth_daily(build=False)
        log(f"요약 표 {len(b)}일, {y}년 마지막 줄: {b[b.index.year == y].tail(1).to_dict('records')}")
        sys.exit(0)
    log("1/3 전 종목 하루 요약 (연도별, 끝난 해는 건너뜀)")
    krx_daily.build_summary(log=log)
    breadth = krx_daily.breadth_daily(build=False)
    log(f"2/3 검증 계산 ({len(breadth)}일)")
    res, chosen, raw2 = run(breadth)
    if "--no-save" not in args:
        log("3/3 DB에 저장")
        save(res, chosen, raw2, breadth)
    show = {k: v for k, v in res.items() if k not in ("v1", "v2")}
    print(json.dumps(show, ensure_ascii=False, indent=1))
    for key in ("v1", "v2"):
        print(key, json.dumps(res[key]["validity"], ensure_ascii=False))
        print("   사건:", [(e["name"], e["score"], e["hit"]) for e in res[key]["events"]])
        print("   한 달 뒤:", [(r["band"], r["days"], round(r["avg20"] or 0, 2), r["clear"]) for r in res[key]["backtest"]])
    log("끝")
