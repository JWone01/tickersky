"""투자매력도 과거 검증 — 지금 화면의 점수 규칙을 2015~2026년 매달 말에 그대로 다시 계산해,
점수가 높았던 종목 묶음이 그다음 한 달 동안 실제로 어땠는지 본다.

    .venv/bin/python -m backend.validate_attract fetch        # 매달 말 KRX 자료(시가총액·재무·수급) 받기, 이어 받기 (약 40분)
    .venv/bin/python -m backend.validate_attract fetch-year 2020   # 한 해만 (fetch가 연도마다 새 프로세스로 부름)
    .venv/bin/python -m backend.validate_attract prices       # 전 종목 일별 등락률·거래대금 행렬 만들기 (연도별로 읽음)
    .venv/bin/python -m backend.validate_attract run          # 검증하고 data/attract_validation.json 저장
    .venv/bin/python -m backend.validate_attract run --test 2020   # 한 해만 계산해 보고 끝

서버에서는 낮은 우선순위로 뒤에서 돌린다:
    nohup nice -n 19 ionice -c3 .venv/bin/python -m backend.validate_attract fetch > data/attract_fetch.log 2>&1 &

같은 점수 규칙 (engine.attractiveness를 그대로 부름)
- 대상: 그달 말 기준 코스피 시가총액 상위 120 + 코스닥 상위 60. 그 뒤 상장폐지된 종목도 포함(생존 편향 없음).
- 재무: 그달 말 KRX PER·PBR·배당수익률·EPS·BPS, EPS 증가율은 12개월 전 EPS와 비교.
- 차트: KRX 날짜별 등락률로 만든 수정주가의 이동평균 배열, 6개월(마지막 1개월 제외) 수익률, 코스피 대비 3개월.
  거래량 증가는 원본에 거래량이 없어 거래대금(20일 ÷ 120일)으로 대신한다.
- 수급: 그달 마지막 20거래일 외국인·기관 순매수 금액 ÷ 시가총액.

미리 정한 판정 기준 (2026-11-27, 결과를 보기 전에 정함. 결과가 기대와 달라도 바꾸지 않는다)
- 점수 순으로 5묶음(상위 20% … 하위 20%)으로 나누고, 다음 달 수익률을 같은 금액씩 담았다고 보고 평균한다.
- 기간: 2015-01 말 ~ 마지막 완성된 달. 수수료·세금은 빼지 않는다(묶음 간 비교용).
- H1 (구분력): '상위 20% − 하위 20%' 월 수익률 차이의 평균이 0보다 크고 t값이 2.0 이상이면 통과.
- H2 (위험): 상위 20% 묶음의 연 변동성과 최대 낙폭이 둘 다 하위 20% 묶음보다 작으면 통과.
- H3 (꾸준함): 상위 20% 묶음이 대상 전체 평균보다 높았던 달이 55% 이상이면 통과.
- H1을 통과하면 화면에 "과거에 점수 상위 묶음의 다음 달 수익률이 더 높았다"고 숫자와 함께 적는다.
  통과하지 못하면 "과거에 의미 있는 차이가 없었다"고 그대로 적고, 등급은 지금처럼 '상대 순위'로만 둔다.
- 재무만·차트만·수급만 점수, 등급별 평균은 참고로만 보여 주고 판정에 쓰지 않는다.
"""
import json
import subprocess
import sys
import time
from datetime import date

import numpy as np
import pandas as pd
from sqlalchemy import create_engine, text

from . import engine as E
from .collect import UNIVERSE_SIZE
from .db import ROOT
from .db import engine as db

SNAP = create_engine(f"sqlite:///{ROOT / 'data' / 'attract_snap.db'}", future=True)
PRICES = ROOT / "data" / "prices_all.npz"
OUT = ROOT / "data" / "attract_validation.json"
FIRST_YEAR = 2014  # 2014년 자료는 12개월 전 EPS용, 평가는 2015-01부터
EVAL_FROM = "2015-01"
CRITERIA = {"h1_t": 2.0, "h3_hit": 0.55, "groups": 5}


# ---------------------------------------------------------------- 날짜

def trading_days():
    from .krx_daily import RAW
    with RAW.connect() as c:
        return [r[0] for r in c.execute(text("select date from breadth order by date"))]


def month_ends(days=None):
    """각 달의 마지막 거래일 (마지막 달은 끝나지 않았을 수 있어 뺀다)."""
    days = days or trading_days()
    s = pd.Series(days, index=pd.to_datetime(days))
    ends = s.groupby(s.index.to_period("M")).last()
    return ends.iloc[:-1].tolist()


# ---------------------------------------------------------------- KRX 매달 말 자료 받기

def _done():
    with SNAP.begin() as c:
        c.execute(text("create table if not exists snap_done (date text primary key)"))
        return {r[0] for r in c.execute(text("select date from snap_done"))}


def fetch_one(d, days):
    """한 달 말 하루치: 시장별 시가총액, 전 종목 재무, 마지막 20거래일 외국인·기관 순매수."""
    from . import krx
    stock = krx._stock()
    ymd = d.replace("-", "")
    caps = []
    for m in ("KOSPI", "KOSDAQ"):
        x = krx._safe(stock.get_market_cap, ymd, market=m)
        if x is None:
            return False
        caps.append(pd.DataFrame({"code": x.index, "market": m, "marcap": x["시가총액"].values}))
    cap = pd.concat(caps).drop_duplicates("code", keep="first")
    f = krx._safe(stock.get_market_fundamental, ymd, market="ALL")
    if f is None:
        return False
    fund = f[["PER", "PBR", "DIV", "EPS", "BPS"]].copy()
    fund.columns = ["per", "pbr", "div", "eps", "bps"]
    fund = fund.reset_index().rename(columns={fund.index.name or "index": "code"})
    i = days.index(d)
    start = days[max(0, i - 19)].replace("-", "")
    flows = {}
    for key, inv in (("foreign_20d", "외국인"), ("inst_20d", "기관합계")):
        parts = []
        for m in ("KOSPI", "KOSDAQ"):
            x = krx._safe(stock.get_market_net_purchases_of_equities, start, ymd, m, inv)
            if x is not None:
                parts.append(x["순매수거래대금"])
        # 20일 사이 코스닥 → 코스피로 옮긴 종목은 두 시장에 다 나오므로 더한다
        flows[key] = pd.concat(parts).groupby(level=0).sum() if parts else pd.Series(dtype=float)
    flow = pd.DataFrame(flows)
    flow.index.name = "code"
    flow = flow.reset_index()
    for df in (cap, fund, flow):
        df.insert(0, "date", d)
    with SNAP.begin() as c:
        have = {r[0] for r in c.execute(text("select name from sqlite_master where type = 'table'"))}
        for t in ("snap_cap", "snap_fund", "snap_flow"):
            if t in have:
                c.execute(text(f"delete from {t} where date = :d"), {"d": d})
    cap.to_sql("snap_cap", SNAP, if_exists="append", index=False)
    fund.to_sql("snap_fund", SNAP, if_exists="append", index=False)
    flow.to_sql("snap_flow", SNAP, if_exists="append", index=False)
    _done()  # snap_done 표가 없으면 만든다
    with SNAP.begin() as c:
        c.execute(text("insert or replace into snap_done values (:d)"), {"d": d})
    return True


def fetch_year(year):
    from .env import load_env
    load_env()
    from . import krx
    if not krx.enabled():
        raise SystemExit("KRX 계정(.env의 KRX_ID·KRX_PW)이 필요해요")
    days = trading_days()
    todo = [d for d in month_ends(days) if d.startswith(str(year)) and d not in _done()]
    for d in todo:
        t = time.time()
        try:
            ok = fetch_one(d, days)
        except Exception as e:  # 한 달이 실패해도 나머지는 받는다 (다음 실행 때 다시)
            print(f"  {d} 오류: {type(e).__name__}: {e}", flush=True)
            ok = False
        print(f"{d} {'완료' if ok else '실패(다음에 다시)'} {time.time() - t:.0f}초", flush=True)


def fetch():
    """연도마다 새 프로세스로 받는다(KRX 로그인이 1시간 뒤 만료되므로)."""
    last = int(trading_days()[-1][:4])
    for y in range(FIRST_YEAR, last + 1):
        subprocess.run([sys.executable, "-m", "backend.validate_attract", "fetch-year", str(y)], check=False)


# ---------------------------------------------------------------- 가격 행렬 (원본을 연도별로 읽음)

def build_prices(log=print):
    from .krx_daily import RAW
    rates, amts = [], []
    last = int(trading_days()[-1][:4])
    for y in range(FIRST_YEAR, last + 1):
        t = time.time()
        df = pd.read_sql(text("select date, code, rate, amount from raw where date between :a and :b and close > 0"),
                         RAW, params={"a": f"{y}-01-01", "b": f"{y}-12-31"})
        rates.append(df.pivot(index="date", columns="code", values="rate"))
        amts.append(df.pivot(index="date", columns="code", values="amount"))
        log(f"  {y}: {len(df):,}행 {time.time() - t:.1f}초")
        del df
    r = pd.concat(rates).sort_index()
    a = pd.concat(amts).reindex(index=r.index, columns=r.columns)
    np.savez_compressed(PRICES, dates=r.index.values.astype(str), codes=r.columns.values.astype(str),
                        rate=r.values.astype(np.float32), amount=(a.values / 1e6).astype(np.float32))
    log(f"가격 행렬 {r.shape[0]}일 × {r.shape[1]}종목 → {PRICES.name}")


def load_prices():
    z = np.load(PRICES)
    idx = pd.to_datetime(z["dates"])
    rate = pd.DataFrame(z["rate"] / 100.0, index=idx, columns=z["codes"])
    amount = pd.DataFrame(z["amount"], index=idx, columns=z["codes"])
    return rate, amount


# ---------------------------------------------------------------- 그달 말 점수

def signals_at(i, rate, level, amount, kospi, codes):
    """i번째 거래일 기준, 대상 종목의 차트 지표 (engine.stock_signals와 같은 정의)."""
    win = level.iloc[max(0, i - 259): i + 1]
    have = rate.iloc[: i + 1][codes].notna().sum()
    rows = []
    for code in codes:
        if have.get(code, 0) < 260:
            continue
        c = win[code].values
        a = amount.iloc[i - 119: i + 1][code].values
        rows.append({
            "code": code, "close": c[-1], "ma20": c[-20:].mean(), "ma60": c[-60:].mean(), "ma120": c[-120:].mean(),
            "mom6": (c[-22] / c[-148] - 1) * 100,
            "rs3": ((c[-1] / c[-64] - 1) - (kospi.iloc[i] / kospi.iloc[i - 63] - 1)) * 100,
            "vol_ratio": np.nanmean(a[-20:]) / np.nanmean(a) if np.nanmean(a) > 0 else np.nan,
        })
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["trend"] = 25 * ((df.close > df.ma20).astype(int) + (df.close > df.ma60) + (df.ma20 > df.ma60) + (df.ma60 > df.ma120))
    df["mom_rank"] = E._pct_rank(df["mom6"])
    df["rs_rank"] = E._pct_rank(df["rs3"])
    return df


def _snap(table, d):
    return pd.read_sql(text(f"select * from {table} where date = :d"), SNAP, params={"d": d}).drop(columns="date")


def scores_at(d, d_1y, i, rate, level, amount, kospi):
    cap = _snap("snap_cap", d)
    uni = pd.concat([cap[cap.market == m].nlargest(n, "marcap") for m, n in UNIVERSE_SIZE.items()])
    codes = [c for c in uni["code"] if c in rate.columns]
    sig = signals_at(i, rate, level, amount, kospi, codes)
    if sig.empty:
        return sig
    fund = _snap("snap_fund", d)
    if d_1y:
        ago = _snap("snap_fund", d_1y).set_index("code")["eps"]
        fund["eps_1y"] = fund["code"].map(ago)
    else:
        fund["eps_1y"] = np.nan
    flows = _snap("snap_flow", d)
    marcap = uni.set_index("code")["marcap"]
    out = E.attractiveness(sig, fund, flows, marcap)
    return out[["code", "total_score", "fin_score", "chart_score", "flow_score", "grade"]]


# ---------------------------------------------------------------- 검증

def _stats(monthly):
    """월 수익률 → 연 수익률(복리), 연 변동성, 최대 낙폭."""
    m = pd.Series(monthly).dropna()
    curve = (1 + m).cumprod()
    years = len(m) / 12
    return {"cagr": float(curve.iloc[-1] ** (1 / years) - 1) if years else None,
            "vol": float(m.std() * np.sqrt(12)),
            "mdd": float((curve / curve.cummax() - 1).min()),
            "mean": float(m.mean())}


def _tstat(x):
    x = pd.Series(x).dropna()
    return float(x.mean() / (x.std() / np.sqrt(len(x)))) if len(x) > 2 and x.std() > 0 else 0.0


def _groups(score, fwd, k=5):
    """점수 순 k묶음 평균 다음 달 수익률. 1 = 하위, k = 상위."""
    d = pd.DataFrame({"s": score, "r": fwd}).dropna()
    if len(d) < k * 5:
        return None
    q = pd.qcut(d["s"].rank(method="first"), k, labels=range(1, k + 1))
    return d.groupby(q, observed=True)["r"].mean()


def run(test_year=None, log=print):
    rate, amount = load_prices()
    level = (1 + rate.fillna(0)).cumprod()
    k = pd.read_sql("select date, kospi_close from market_daily", db, parse_dates=["date"]).set_index("date")["kospi_close"]
    kospi = k.reindex(rate.index).ffill()
    ends = [d for d in month_ends() if d in _done()]
    pos = {d: i for i, d in enumerate(rate.index.strftime("%Y-%m-%d"))}
    k_groups = CRITERIA["groups"]
    rows, kinds = [], {"total_score": [], "fin_score": [], "chart_score": [], "flow_score": []}
    grade_ret = []
    for n, d in enumerate(ends[:-1]):
        if d[:7] < EVAL_FROM or (test_year and not d.startswith(str(test_year))):
            continue
        nxt = ends[n + 1]
        i, j = pos[d], pos[nxt]
        d_1y = next((x for x in ends if x[:7] == f"{int(d[:4]) - 1}{d[4:7]}"), None)
        t = time.time()
        sc = scores_at(d, d_1y, i, rate, level, amount, kospi)
        if sc.empty:
            continue
        # 다음 달 수익률: 상장폐지 뒤는 0(현금)으로 본다
        fwd = (1 + rate.iloc[i + 1: j + 1][sc["code"]].fillna(0)).prod() - 1
        sc["fwd"] = sc["code"].map(fwd)
        row = {"date": d, "n": len(sc), "all": float(sc["fwd"].mean()),
               "kospi": float(kospi.iloc[j] / kospi.iloc[i] - 1)}
        for kind in kinds:
            g = _groups(sc[kind], sc["fwd"], k_groups)
            if g is not None:
                kinds[kind].append({"date": d, **{f"q{q}": float(v) for q, v in g.items()}})
        g = kinds["total_score"][-1] if kinds["total_score"] and kinds["total_score"][-1]["date"] == d else None
        if g:
            row.update({f"q{q}": g[f"q{q}"] for q in range(1, k_groups + 1)})
        rows.append(row)
        for gr, v in sc.groupby("grade")["fwd"]:
            grade_ret.append({"date": d, "grade": gr, "ret": float(v.mean()), "n": int(len(v))})
        log(f"  {d}: {len(sc)}종목, 상위 {row.get(f'q{k_groups}', 0) * 100:+.1f}% / 하위 {row.get('q1', 0) * 100:+.1f}% "
            f"/ 전체 {row['all'] * 100:+.1f}% ({time.time() - t:.1f}초)")
    df = pd.DataFrame(rows).set_index("date")
    top, bot = f"q{k_groups}", "q1"
    spread = df[top] - df[bot]
    s_top, s_bot, s_all = _stats(df[top]), _stats(df[bot]), _stats(df["all"])
    hit = float((df[top] > df["all"]).mean())
    h1 = bool(spread.mean() > 0 and _tstat(spread) >= CRITERIA["h1_t"])
    h2 = bool(s_top["vol"] < s_bot["vol"] and s_top["mdd"] > s_bot["mdd"])
    h3 = bool(hit >= CRITERIA["h3_hit"])

    def period(a, b):
        x = df[(df.index >= a) & (df.index <= b)]
        sp = x[top] - x[bot]
        return {"months": len(x), "spread": float(sp.mean()), "t": _tstat(sp), "top": _stats(x[top]), "bottom": _stats(x[bot])}

    parts = {}
    for kind, lst in kinds.items():
        if not lst:
            continue
        g = pd.DataFrame(lst).set_index("date")
        sp = g[top] - g[bot]
        parts[kind] = {"spread": float(sp.mean()), "t": _tstat(sp), "groups": {q: float(g[q].mean()) for q in g.columns}}
    gr = pd.DataFrame(grade_ret)
    by_grade = []
    if not gr.empty:
        for name, x in gr.groupby("grade"):
            by_grade.append({"grade": name, "mean": float(x["ret"].mean()), "months": int(len(x)), "avg_n": float(x["n"].mean())})
    order = [g for _, g in E.GRADES]
    by_grade.sort(key=lambda x: order.index(x["grade"]) if x["grade"] in order else 99)
    curves = {c: [round(float(v), 4) for v in (1 + df[c]).cumprod()] for c in [*[f"q{q}" for q in range(1, k_groups + 1)], "all", "kospi"]}
    res = {
        "asof": df.index[-1], "from": df.index[0], "months": len(df), "avg_n": float(df["n"].mean()),
        "criteria": CRITERIA,
        "verdict": {"h1": h1, "h2": h2, "h3": h3},
        "spread": {"mean": float(spread.mean()), "t": _tstat(spread), "win": float((spread > 0).mean())},
        "top": s_top, "bottom": s_bot, "all": s_all, "kospi": _stats(df["kospi"]), "hit": hit,
        "groups": {f"q{q}": _stats(df[f"q{q}"]) for q in range(1, k_groups + 1)},
        "periods": {"2015-2020": period("2015-01", "2020-12-31"), "2021-": period("2021-01", "2099-12-31")},
        "parts": parts, "by_grade": by_grade,
        "curve": {"dates": list(df.index), **curves},
    }
    if not test_year:
        OUT.write_text(json.dumps(res, ensure_ascii=False, indent=1))
    return res


def load():
    """저장된 검증 결과(없으면 None)."""
    return json.loads(OUT.read_text()) if OUT.exists() else None


def _print(r):
    p = lambda v: f"{v * 100:+.2f}%"
    print(f"기간 {r['from']} ~ {r['asof']} ({r['months']}개월, 평균 {r['avg_n']:.0f}종목)")
    print(f"상위−하위 월 평균 {p(r['spread']['mean'])}, t={r['spread']['t']:.2f}, 이긴 달 {r['spread']['win'] * 100:.0f}%")
    for name in ("top", "bottom", "all", "kospi"):
        s = r[name]
        print(f"  {name:<7} 연 {p(s['cagr'])}  변동성 {s['vol'] * 100:.1f}%  최대 낙폭 {s['mdd'] * 100:.1f}%")
    print(f"상위가 전체보다 높았던 달 {r['hit'] * 100:.0f}%")
    print(f"판정 H1 {r['verdict']['h1']} · H2 {r['verdict']['h2']} · H3 {r['verdict']['h3']}")
    for k, v in r["parts"].items():
        print(f"  {k}: 상위−하위 {p(v['spread'])} t={v['t']:.2f}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    if a[0] == "fetch":
        fetch()
    elif a[0] == "fetch-year":
        fetch_year(int(a[1]))
    elif a[0] == "prices":
        build_prices()
    elif a[0] == "run":
        ty = int(a[a.index("--test") + 1]) if "--test" in a else None
        _print(run(ty))
