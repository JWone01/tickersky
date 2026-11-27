"""FastAPI 서버. 파이프라인이 저장한 DB를 읽어 화면용 JSON을 돌려준다.

    .venv/bin/uvicorn backend.api:app --port 5281
"""
import json
from datetime import timedelta
from pathlib import Path
import threading
import time

import FinanceDataReader as fdr
import numpy as np
import pandas as pd
from sqlalchemy import text
from fastapi import Cookie, FastAPI, HTTPException

from . import ai, board, collect, dividend, engine as E, fx, movers, news, pipeline, portfolio, realtime, sectors
from .community import _holdings_of, _require_admin, hub, router as community_router, user_from_token
from .db import engine as db
from .env import load_env

load_env()
app = FastAPI(title="TickerSky 주식날씨 API")
app.include_router(community_router)
app.include_router(board.router)
SIGNAL_KEYS = [s[0] for s in E.SIGNALS]  # 기존 지수. 새 지수를 쓰게 되면 S.load가 S.keys를 바꾼다


class State:
    lock = threading.Lock()
    refreshing = False

    def load(self):
        # 검증(validate_index)에서 새 지수가 미리 정한 기준을 통과했으면 새 지수를 홈의 점수로 쓴다
        self.validation, self.version, self.signals_def = None, "v1", E.SIGNALS
        try:
            self.validation = json.loads(pd.read_sql("select json from index_validation", db)["json"].iloc[0])
            if self.validation.get("adopt_v2"):
                self.version, self.signals_def = "v2", E.SIGNALS_V2
        except Exception:
            pass
        self.keys = [s[0] for s in self.signals_def]
        sfx = "_v2" if self.version == "v2" else ""
        idx = pd.read_sql(f"select * from index_daily{sfx}", db, parse_dates=["date"]).set_index("date")
        market = pd.read_sql("select * from market_daily", db, parse_dates=["date"]).set_index("date")
        comp = pd.read_sql(f"select * from index_components{sfx}", db, parse_dates=["date"])
        score = comp.pivot(index="date", columns="signal", values="score")[self.keys]
        raw = comp.pivot(index="date", columns="signal", values="raw")[self.keys]
        if self.version == "v2":
            self.breadth = pd.read_sql("select * from breadth_daily", db, parse_dates=["date"]).set_index("date")
            self.bonds = pd.read_sql("select * from bond_daily", db, parse_dates=["date"]).set_index("date")
        sig = pd.read_sql("select * from stock_signals", db)
        # 설명 문장은 저장된 숫자로 다시 만든다 (문구를 고치면 파이프라인을 다시 돌리지 않아도 바로 반영)
        try:
            sig["reasons"] = sig.apply(lambda x: E._signal(x)[1], axis=1)
        except Exception:
            sig["reasons"] = sig["reasons"].map(json.loads)
        prices = pd.read_sql("select code, date, open, high, low, close, volume from stock_prices",
                             db, parse_dates=["date"])
        def optional(table, **kw):
            try:
                return pd.read_sql(f"select * from {table}", db, **kw)
            except Exception:  # KRX 보강 데이터를 아직 받지 않았으면 테이블이 없다
                return None

        flows = optional("investor_flows", parse_dates=["date"])
        self.valuation = optional("market_valuation", parse_dates=["date"])
        self.fund_all = optional("fundamentals_all")
        self.sectors = optional("sector_changes")
        self.shorting = optional("shorting_daily", parse_dates=["date"])
        self.score_hist = optional("stock_score_history")
        stocks = pd.read_sql("select * from stocks", db)

        kospi = market["kospi_close"]
        self.idx, self.market, self.score, self.raw = idx, market, score, raw
        self.signals = sig.set_index("code")
        self.ohlc = {c: g.drop(columns="code").sort_values("date") for c, g in prices.groupby("code")}
        self.spark = {c: g["close"].iloc[-20:].round(0).tolist() for c, g in self.ohlc.items()}
        self.bt = E.backtest(idx, kospi)
        self.analogs = E.analogs(score, kospi)
        self.flows = flows
        self.listing_db = stocks
        self.listing, self.listing_at = stocks, 0.0
        board._names.update(zip(stocks["code"], stocks["name"]))  # 게시판 글의 종목 이름
        self.listing_src = "saved"  # live · krx · saved
        self.listing_time = self.idx.index[-1].strftime("%Y-%m-%d") + " 마감"


S = State()
S.load()
# 배당 빠른 순 정렬을 위해 대상 종목의 배당 일정을 뒤에서 미리 채운다 (DB에 있으면 바로 끝남)
threading.Thread(target=dividend.warm, args=(list(S.signals.index),), daemon=True).start()
# '어떤 업종이 올랐나'를 눌렀을 때 보여줄 업종 구성 종목
threading.Thread(target=sectors.load, args=(S.idx.index[-1].strftime("%Y-%m-%d"),), daemon=True).start()


def live_listing():
    """전 종목 시세. 60초 캐시.

    네이버 실시간 목록 → (실패 시) KRX 목록 → (실패 시) 마지막 저장본 순으로 쓴다.
    S.listing_src에 지금 쓰는 출처와 기준 시각을 남겨 화면에 보여준다.
    """
    if time.time() - S.listing_at > 60:
        for src, fn in (("live", collect.fetch_listing_live), ("krx", collect.fetch_listing)):
            try:
                fresh = fn()
                if len(fresh) < 1000:
                    raise ValueError("목록이 너무 짧음")
                fresh["in_universe"] = fresh["code"].isin(S.signals.index).astype(int)
                # 실시간 목록에 없는 시가·고가·저가는 저장본으로 채우지 않는다(날짜가 다르므로)
                S.listing, S.listing_src = fresh, src
                ts = fresh["traded_at"].dropna().max() if "traded_at" in fresh else None
                S.listing_time = (ts[:16].replace("T", " ") if isinstance(ts, str) else time.strftime("%Y-%m-%d %H:%M"))
                break
            except Exception:
                continue
        S.listing_at = time.time()
    return S.listing


def r(x, n=2):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)


# ---------------------------------------------------------------- 브리핑

@app.get("/api/overview")
def overview():
    idx, m = S.idx, S.market
    today = idx.index[-1]
    score = float(idx["score"].iloc[-1])
    prev = idx["score"]
    hv = E.house_view(score, S.bt)

    comps = []
    for key, name, desc, direction in S.signals_def:
        comps.append({"key": key, "name": name, "desc": desc, "direction": direction,
                      "raw": r(S.raw[key].iloc[-1], 4), "score": r(S.score[key].iloc[-1], 1)})

    listing = live_listing()
    counts = listing["change_code"].value_counts()
    breadth = {"up": int(counts.get(1, 0)), "flat": int(counts.get(3, 0)), "down": int(counts.get(2, 0))}
    breadth["up_pct"] = r(breadth["up"] / max(1, breadth["up"] + breadth["down"]) * 100)
    breadth_by = {"ALL": {k: breadth[k] for k in ("up", "flat", "down")}}
    for mk in ("KOSPI", "KOSDAQ"):
        cc = listing.loc[listing["market"] == mk, "change_code"].value_counts()
        breadth_by[mk] = {"up": int(cc.get(1, 0)), "flat": int(cc.get(3, 0)), "down": int(cc.get(2, 0))}

    kospi = listing[listing["market"] == "KOSPI"]
    top10 = kospi.nlargest(10, "marcap")
    total = kospi["amount"].sum()
    parts = [{"name": n, "share": r(a / total * 100, 1)}
             for n, a in zip(top10["name"].iloc[:2], top10["amount"].iloc[:2])]
    parts.append({"name": "그 외 상위 8종목", "share": r(top10["amount"].iloc[2:].sum() / total * 100, 1)})
    parts.append({"name": "나머지", "share": r(100 - sum(p["share"] for p in parts), 1)})

    def mkt(col):
        s = m[col]
        return {"close": r(s.iloc[-1]), "change_pct": r((s.iloc[-1] / s.iloc[-2] - 1) * 100),
                "from_high_pct": r((s.iloc[-1] / s.iloc[-252:].max() - 1) * 100, 1)}

    amount = m["kospi_amount"] + m["kosdaq_amount"]
    flows = None
    if S.flows is not None and len(S.flows):
        last = S.flows[S.flows["date"] == S.flows["date"].max()]
        flows = [{"market": x.market, "foreign": r(x.foreign / 1e8, 0), "inst": r(x.inst / 1e8, 0),
                  "indiv": r(x.indiv / 1e8, 0)} for x in last.itertuples()]

    return {
        "asof": today.strftime("%Y-%m-%d"),
        "score": r(score, 1),
        "band": hv["band"],
        "change_1d": r(score - prev.iloc[-2], 1),
        "change_1w": r(score - prev.iloc[-6], 1),
        "change_1m": r(score - prev.iloc[-21], 1),
        "kospi": mkt("kospi_close"),
        "kosdaq": mkt("kosdaq_close"),
        "amount": {"today": r(amount.iloc[-1] / 1e12, 1), "avg20": r(amount.iloc[-20:].mean() / 1e12, 1)},
        "house_view": hv,
        "components": comps,
        "breadth": breadth,
        "breadth_by": breadth_by,
        "concentration": {"top10": r(top10["amount"].sum() / total * 100, 1), "parts": parts},
        # 오른·내린 종목 수의 출처와 기준 시각 (live: 실시간 목록, krx: KRX 목록, saved: 마지막 저장본)
        "breadth_src": S.listing_src, "breadth_time": S.listing_time,
        "flows_date": S.flows["date"].max().strftime("%Y-%m-%d") if S.flows is not None and len(S.flows) else None,
        "size_season": r(S.score["risk_appetite"].iloc[-1], 0),
        "flows": flows,
        "briefing": briefing(score, hv, comps),
    }


def briefing(score, hv, comps):
    k = S.market["kospi_close"]
    chg = (k.iloc[-1] / k.iloc[-2] - 1) * 100
    b, base = hv["band_stats"], hv["base_stats"]
    move = f"{abs(chg):.1f}% {'올랐어요' if chg > 0 else '내렸어요' if chg < 0 else '그대로예요'}"
    if hv["clear"]:
        vs = f"평소(+{base['avg20']:.1f}%)보다 뚜렷하게 {'높았어요' if hv['excess20'] > 0 else '낮았어요'}"
    else:
        vs = f"평소(+{base['avg20']:.1f}%)와 뚜렷한 차이는 없었어요"
    a = S.analogs
    up = sum(1 for x in a if x["fwd20"] > 0)
    base_up = base["win20"] / 100
    # 10개 표본의 오차(약 ±16%p)를 감안해, 평소 상승 비율과 20%p 넘게 차이 날 때만 '다르다'고 말한다.
    if abs(up / len(a) - base_up) < 0.2:
        analog = (f"지금과 비슷했던 과거 {len(a)}번 중 {up}번은 한 달 뒤 코스피가 올랐어요. "
                  f"평소에도 {base_up * 100:.0f}%는 오르기 때문에 특별한 신호로 보긴 어려워요.")
    else:
        analog = (f"지금과 비슷했던 과거 {len(a)}번 중 {up}번은 한 달 뒤 코스피가 올랐어요. "
                  f"평소({base_up * 100:.0f}%)보다 {'자주' if up / len(a) > base_up else '드물게'} 올랐지만, 사례가 적어 참고만 하세요.")
    return [
        f"오늘 코스피는 {k.iloc[-1]:,.0f}으로 어제보다 {move}.",
        f"시장 분위기는 100점 만점에 {score:.0f}점, '{hv['band']}' 상태예요.",
        f"과거 '{hv['band']}' 상태였을 때 한 달 뒤 코스피는 평균 {b['avg20']:+.1f}% 움직여, {vs}.",
        analog,
    ]


@app.get("/api/history")
def history(days: int = 750):
    idx = S.idx.iloc[-days:]
    k = S.market["kospi_close"].reindex(idx.index)
    return {"dates": [d.strftime("%Y-%m-%d") for d in idx.index],
            "score": [r(x, 1) for x in idx["score"]], "kospi": [r(x) for x in k]}


@app.get("/api/analogs")
def analogs():
    return {"today": S.idx.index[-1].strftime("%Y-%m-%d"), "items": S.analogs}


@app.get("/api/backtest")
def backtest():
    return {"rows": S.bt, "start": S.idx.index[0].strftime("%Y-%m-%d"),
            "end": S.idx.index[-1].strftime("%Y-%m-%d")}


# ---------------------------------------------------------------- KRX 보강 정보 (점수에 넣지 않음)

SHORT_BAN = (pd.Timestamp("2023-11-06"), pd.Timestamp("2025-03-30"))  # 공매도 전면 금지 기간


def _level(p):
    """백분위(0~100) → 다섯 단계 말."""
    return ["매우 낮은", "낮은", "보통", "높은", "매우 높은"][min(4, int(p // 20))]


def _flows_view():
    f = S.flows
    if f is None or not len(f):
        return None
    cols = ["foreign", "inst", "indiv"]
    by_day = f.groupby("date")[cols].sum().sort_index()
    last = by_day.iloc[-1]
    last20 = by_day.iloc[-20:].sum()
    eok = lambda v: r(v / 1e8, 0)
    return {
        "date": by_day.index[-1].strftime("%Y-%m-%d"),
        "today": {k: eok(last[k]) for k in cols},
        "month": {k: eok(last20[k]) for k in cols},
        "series": {k: [eok(v) for v in by_day[k].iloc[-20:].cumsum()] for k in cols},
    }


def _valuation_view():
    v = S.valuation
    if v is None or len(v) < 250:
        return None
    v = v.sort_values("date")
    now = v.iloc[-1]
    pct = float((v["pbr"] < now["pbr"]).mean() * 100)
    return {
        "date": now["date"].strftime("%Y-%m-%d"),
        "since": v["date"].iloc[0].strftime("%Y"),
        "per": r(now["per"]), "pbr": r(now["pbr"]), "div": r(now["div"]),
        "pbr_pct": r(pct, 0),
        "level": ["매우 싼 편", "싼 편", "보통", "비싼 편", "매우 비싼 편"][min(4, int(pct // 20))],
        "pbr_series": [r(x) for x in v["pbr"].iloc[-750:]],
    }


def _sectors_view():
    """업종 등락. 오늘 값은 장중이면 구성 종목으로 낸 실시간 추정, 아니면 KRX 업종 지수 마감 값."""
    s = S.sectors
    if s is None or not len(s):
        return None
    live = {}
    try:
        # 오늘 마감 업종 지수가 이미 있으면(장 마감 후 새로고침) 추정치 대신 그것을 쓴다
        lst = live_listing()
        fresh = S.idx.index[-1].strftime("%Y-%m-%d") >= _live_day()
        live = sectors.live_changes(lst) if S.listing_src == "live" and not fresh else {}
    except Exception:
        pass
    rows = []
    for x in s.itertuples():
        lv = live.get(x.name)
        rows.append({"name": x.name, "chg_1d": r(lv if lv is not None else x.chg_1d),
                     "chg_1w": r(x.chg_1w), "has_members": bool(sectors.members(x.name))})
    rows.sort(key=lambda x: x["chg_1d"] if x["chg_1d"] is not None else -999, reverse=True)
    return {"rows": rows, "live": bool(live), "time": S.listing_time if live else None,
            "asof": S.idx.index[-1].strftime("%Y-%m-%d")}


@app.get("/api/sectors/{name}")
def sector_stocks(name: str):
    """업종 구성 종목의 지금 시세 (시가총액 큰 순)."""
    codes = sectors.members(name)
    if not codes:
        raise HTTPException(503, "업종 구성 종목을 아직 불러오지 못했어요" if sectors.state["loading"]
                            else "업종 구성 종목 정보가 없어요 (KRX 계정이 필요해요)")
    lst = live_listing()
    df = lst[lst["code"].isin(codes)].sort_values("marcap", ascending=False)
    rows = [{"code": x.code, "name": x.name, "market": x.market, "close": r(x.close, 0),
             "change_pct": r(x.change_pct), "amount": r(x.amount / 1e8, 0), "marcap": r(x.marcap / 1e8, 0)}
            for x in df.itertuples()]
    up = sum(1 for x in rows if (x["change_pct"] or 0) > 0)
    down = sum(1 for x in rows if (x["change_pct"] or 0) < 0)
    return {"name": name, "rows": rows, "up": up, "down": down, "flat": len(rows) - up - down,
            "live": S.listing_src == "live", "time": S.listing_time, "members_date": sectors.state["date"]}


def _shorting_view():
    sh = S.shorting
    if sh is None or not len(sh):
        return None
    amt = S.market["kospi_amount"] + S.market["kosdaq_amount"]
    total = sh.groupby("date")["short_value"].sum()
    ratio = (total / amt.reindex(total.index) * 100).dropna().sort_index()
    ratio = ratio[ratio > 0].iloc[-250:]
    if len(ratio) < 40:
        return None
    recent, base = float(ratio.iloc[-20:].mean()), float(ratio.mean())
    pct = float((ratio < ratio.iloc[-20:].mean()).mean() * 100)
    in_ban = bool(((ratio.index >= SHORT_BAN[0]) & (ratio.index <= SHORT_BAN[1])).any())
    return {
        "date": ratio.index[-1].strftime("%Y-%m-%d"),
        "recent": r(recent), "base": r(base), "level": _level(pct),
        "dates": [d.strftime("%Y-%m-%d") for d in ratio.index],
        "series": [r(x) for x in ratio],
        "ban_note": in_ban,
    }


@app.get("/api/extras")
def extras():
    """KRX 계정이 있을 때만 채워지는 참고 정보. 없는 항목은 null."""
    return {"flows": _flows_view(), "valuation": _valuation_view(),
            "sectors": _sectors_view(), "shorting": _shorting_view()}


# ---------------------------------------------------------------- 시세판 · 종목

def signal_fields(code):
    if code not in S.signals.index:
        return {}
    s = S.signals.loc[code]
    out = {"signal": s["signal"]}
    if "total_score" in s.index:
        out.update({"score": r(s["total_score"], 0), "grade": s["grade"], "rank": int(s["rank"])})
    return out


BOARD_SORT = {
    "score": ("score", False), "marcap": ("marcap", False), "amount": ("amount", False),
    "up": ("change_pct", False), "down": ("change_pct", True), "volume": ("volume", False),
}


@app.get("/api/board")
def board(market: str = "ALL", q: str = "", sort: str = "marcap", limit: int = 100, codes: str = ""):
    df = live_listing().copy()
    if codes:  # 관심종목: 담은 순서대로
        order = [c for c in codes.split(",") if c][:50]
        df = df[df["code"].isin(order)].copy()
        df["_o"] = df["code"].map({c: i for i, c in enumerate(order)})
        df = df.sort_values("_o")
    if market in ("KOSPI", "KOSDAQ"):
        df = df[df["market"] == market]
    if q:
        df = df[df["name"].str.contains(q, case=False, regex=False) | df["code"].str.startswith(q)]
    if sort == "score":
        df = df[df["code"].isin(S.signals.index)].copy()
        df["score"] = df["code"].map(S.signals["total_score"]) if "total_score" in S.signals else np.nan
    divs = {}
    if sort == "dividend":
        # 배당 일정을 확인한 종목 중 다음 배당기준일이 가까운 순 (오늘 포함, 예상 포함)
        for c in df["code"]:
            nd = (dividend.cached(c) or {}).get("next")
            if nd and nd["d_day"] >= 0:
                divs[c] = nd
        df = df[df["code"].isin(divs)].copy()
        df["div_d"] = df["code"].map(lambda c: divs[c]["d_day"])
        df = df.sort_values(["div_d", "marcap"], ascending=[True, False]).head(limit)
    elif not codes:
        col, asc = BOARD_SORT.get(sort, BOARD_SORT["marcap"])
        df = df.sort_values(col, ascending=asc).head(limit)
    rows = []
    for x in df.itertuples():
        rows.append({"code": x.code, "name": x.name, "market": x.market, "close": x.close,
                     "change": x.change, "change_pct": x.change_pct, "volume": x.volume,
                     "amount": r(x.amount / 1e8, 0), "marcap": r(x.marcap / 1e8, 0),
                     **signal_fields(x.code)})
        nd = divs.get(x.code)
        if nd:
            rows[-1]["div"] = {k: nd.get(k) for k in ("d_day", "record", "per_share", "confirmed")}
    return {"rows": rows, "universe": len(S.signals), "div_progress": dividend.progress,
            "updated": time.strftime("%H:%M:%S", time.localtime(S.listing_at))}


def _ohlc(code):
    if code in S.ohlc:
        return S.ohlc[code].set_index("date")
    try:
        g = fdr.DataReader(code, (pd.Timestamp.today() - timedelta(days=3650)).strftime("%Y-%m-%d"))
    except Exception:
        return None
    if g.empty:
        return None
    g = g.rename(columns=str.lower)[["open", "high", "low", "close", "volume"]]
    return g[g["close"] > 0]


def _attract(s):
    """투자매력도 상세. 값이 없는 항목은 null."""
    if "total_score" not in s.index:
        return None
    g = lambda k, n=1: r(s[k], n) if k in s.index else None
    hist = []
    if S.score_hist is not None:
        h = S.score_hist[S.score_hist["code"] == s.name].sort_values("date")
        hist = [{"date": d, "score": r(v, 0)} for d, v in zip(h["date"], h["total_score"])]
    return {
        "score": r(s["total_score"], 0), "grade": s["grade"], "rank": int(s["rank"]),
        "rank_of": int(s["rank_of"]), "history": hist,
        "fin": None if "fin_score" not in s.index else {
            "score": g("fin_score", 0), "roe": g("roe"), "per": g("per"), "pbr": g("pbr"),
            "div": g("div"), "eps_growth": g("eps_growth"),
            "ranks": [g(k, 0) for k in ("r_per", "r_pbr", "r_roe", "r_growth", "r_div")]},
        "chart": {"score": g("chart_score", 0), "trend": g("trend", 0), "mom6": g("mom6"),
                  "rs3": g("rs3"), "vol_ratio": g("vol_ratio", 2),
                  "ranks": [g(k, 0) for k in ("trend", "mom_rank", "rs_rank", "r_vol")]},
        "flow": None if "flow_score" not in s.index else {
            "score": g("flow_score", 0),
            "foreign_1d": r(s["foreign_1d"] / 1e8, 0) if pd.notna(s.get("foreign_1d")) else None,
            "inst_1d": r(s["inst_1d"] / 1e8, 0) if pd.notna(s.get("inst_1d")) else None,
            "foreign_20d": r(s["foreign_20d"] / 1e8, 0) if pd.notna(s.get("foreign_20d")) else None,
            "inst_20d": r(s["inst_20d"] / 1e8, 0) if pd.notna(s.get("inst_20d")) else None,
            "flow_pct": g("flow_pct", 2),
            "ranks": [g(k, 0) for k in ("r_foreign", "r_inst")]},
    }


@app.get("/api/stock/{code}")
def stock(code: str):
    g = _ohlc(code)
    if g is None:
        raise HTTPException(404, "종목을 찾을 수 없습니다")
    ma = {n: g["close"].rolling(n).mean() for n in (5, 20, 60, 120)}
    tail = g.iloc[-2500:]  # 약 10년. 화면에서 휠로 확대·축소한다
    info = live_listing().set_index("code")
    meta = info.loc[code] if code in info.index else None
    val = lambda k: (float(meta[k]) if meta is not None and k in meta.index and pd.notna(meta[k]) else None)
    sig = S.signals.loc[code] if code in S.signals.index else None
    out = {
        "code": code,
        "name": meta["name"] if meta is not None else code,
        "market": meta["market"] if meta is not None else None,
        "close": val("close") or float(g["close"].iloc[-1]),
        "change": val("change"), "change_pct": val("change_pct"),
        "open": val("open"), "high": val("high"), "low": val("low"),
        "volume": val("volume"), "amount": r(val("amount") / 1e8, 0) if val("amount") else None,
        "marcap": r(val("marcap") / 1e8, 0) if val("marcap") else None,
        "dates": [d.strftime("%Y-%m-%d") for d in tail.index],
        "ohlc": {k: [r(x, 0) for x in tail[k]] for k in ("open", "high", "low", "close", "volume")},
        "ma": {str(n): [r(x, 0) for x in ma[n].iloc[-2500:]] for n in ma},
        "high52": r(g["close"].iloc[-252:].max(), 0), "low52": r(g["close"].iloc[-252:].min(), 0),
        "signal": None, "attract": None, "fund": None,
    }
    if sig is not None:
        out["signal"] = {"label": sig["signal"], "reasons": sig["reasons"]}
        out["attract"] = _attract(sig)
        if "per" in sig.index:
            out["fund"] = {k: r(sig[k]) for k in ("per", "pbr", "div", "roe") if k in sig.index}
    return out


@app.get("/api/picks")
def picks():
    s = S.signals.reset_index()

    def pack(df):
        return [{"code": x.code, "name": x.name, "close": x.close, "score": r(x.score, 0),
                 "signal": x.signal, "rsi": r(x.rsi, 0), "ret20": r(x.ret20, 1), "mom6": r(x.mom6, 1),
                 "rs3": r(x.rs3, 1), "vol60": r(x.vol60, 0), "from_high": r(x.from_high, 1),
                 "trend": int(x.trend), "reasons": x.reasons, "spark": S.spark.get(x.code),
                 **{k: r(getattr(x, k)) for k in ("per", "pbr", "div") if hasattr(x, k)}}
                for x in df.itertuples()]

    buys = s[s["signal"].isin(["강한 상승세", "상승세"])].sort_values("score", ascending=False)
    sells = s[s["signal"].isin(["강한 약세", "약세"])].sort_values("score")
    hot = s[(s["rsi"] >= 75)].sort_values("rsi", ascending=False)
    counts = s["signal"].value_counts().to_dict()
    return {"asof": S.idx.index[-1].strftime("%Y-%m-%d"), "universe": len(s),
            "counts": {k: int(v) for k, v in counts.items()},
            "buys": pack(buys.head(15)), "sells": pack(sells.head(15)), "overheated": pack(hot.head(8))}


@app.get("/api/rank/attract")
def attract_rank(code: str = "", limit: int = 10):
    """투자매력도 순위: 상위 limit개 + 이 종목과 바로 앞뒤 종목. 공개 규칙의 상대 순위이며 권유가 아니다."""
    s = S.signals.reset_index().dropna(subset=["rank"]).sort_values("rank")

    def row(x):
        return {"rank": int(x.rank), "code": x.code, "name": x.name, "grade": x.grade,
                "score": r(x.total_score, 0), "ret20": r(x.ret20, 1)}
    top = [row(x) for x in s.head(min(limit, 30)).itertuples()]
    near = []
    if code and code in set(s["code"]):
        i = int(s.index[s["code"] == code][0])
        pos = s.index.get_loc(i)
        near = [row(x) for x in s.iloc[max(0, pos - 1): pos + 2].itertuples()]
    return {"total": int(len(s)), "top": top, "near": near, "asof": S.idx.index[-1].strftime("%Y-%m-%d")}


# ---------------------------------------------------------------- 실시간

_live = {"at": 0.0, "data": None}


def _live_market():
    """장중 잠정 분위기 점수. 마지막 저장일까지의 데이터에 오늘의 실시간 값을 한 줄 붙여 같은 규칙으로 다시 계산한다.

    - 코스피·코스닥 지수: 실시간 (네이버)
    - 오른·내린 종목 수: KRX 전 종목 시세 중 분석 대상 종목 (60초 캐시)
    - 거래대금: 장중에는 하루치가 다 쌓이지 않아 '거래 활발함'이 낮게 나오므로, 장 마감 전까지는 전날 값을 쓴다.
    """
    q = realtime.index_quotes()
    ks, kq = q["KOSPI"], q["KOSDAQ"]
    day = pd.Timestamp(ks["traded_at"][:10])
    m = S.market.iloc[-420:].copy()
    listing = live_listing()
    uni = listing[listing["code"].isin(S.signals.index)]
    cc = uni["change_code"].value_counts()
    row = {"kospi_close": ks["price"], "kosdaq_close": kq["price"],
           "adv": float(cc.get(1, 0)), "dec": float(cc.get(2, 0)), "flat": float(cc.get(3, 0))}
    if day > m.index[-1]:
        row.update(kospi_amount=m["kospi_amount"].iloc[-1], kosdaq_amount=m["kosdaq_amount"].iloc[-1])
        m.loc[day] = row
    else:
        for k, v in row.items():
            m.loc[m.index[-1], k] = v
    if S.version == "v2":
        # 새 지수는 전 종목 기준: 지금 오른·내린 종목 수와 거래대금
        amt = listing["amount"].fillna(0)
        up, down = listing["change_code"] == 1, listing["change_code"] == 2
        bt = {"adv": float(up.sum()), "dec": float(down.sum()),
              "adv_amt": float(amt[up].sum()), "dec_amt": float(amt[down].sum())}
        raw, score = E.live_v2(S.market, S.breadth, S.bonds, fx.history(),
                               {"date": day, "kospi_close": ks["price"], "kosdaq_close": kq["price"]},
                               bt, S.validation["method"])
    else:
        raw, score = E.components(m)
    last = score.iloc[-1]
    total = float(last.mean())
    is_open = ks.get("status") == "OPEN"
    return {
        "time": ks["traded_at"][11:19], "date": day.strftime("%Y-%m-%d"), "open": is_open,
        "provisional": is_open or day > S.idx.index[-1],
        "score": r(total, 1), "band": E.band_of(total),
        **{f"change_{k}": r(total - float(S.idx["score"].iloc[-n + (1 if day > S.idx.index[-1] else 0)]), 1)
           for k, n in (("1d", 2), ("1w", 6), ("1m", 21))},
        "components": {k: r(last[k], 1) for k in S.keys},
        "raw": {k: r(raw[k].iloc[-1], 4) for k in S.keys},
        "kospi": {"close": r(ks["price"]), "change": r(ks["change"]), "change_pct": r(ks["change_pct"])},
        "kosdaq": {"close": r(kq["price"]), "change": r(kq["change"]), "change_pct": r(kq["change_pct"])},
        "source": "네이버 금융",
    }


@app.get("/api/validation/attract")
def validation_attract():
    """투자매력도 과거 검증: 매달 말 점수 5묶음의 다음 달 수익률 (판정 기준은 결과를 보기 전에 정함)."""
    from . import validate_attract
    v = validate_attract.load()
    if not v:
        raise HTTPException(404, "아직 검증 결과가 없어요 (python -m backend.validate_attract run)")
    return v


@app.get("/api/validation")
def validation():
    """기존 지수와 새 지수(CNN 구조 참고)의 동행 타당성·사건 확인·예측 검증, 시장 폭 오차, 환율 교차검증."""
    if not S.validation:
        raise HTTPException(404, "아직 검증 결과가 없어요 (python -m backend.validate_index)")
    names = {k: n for k, n, *_ in E.SIGNALS_V2}
    return {**S.validation, "version": S.version, "signals_v2": [{"key": k, "name": n, "desc": d} for k, n, d, _ in E.SIGNALS_V2],
            "names_v2": names}


@app.get("/api/live/market")
def live_market():
    """실시간 지수와 장중 잠정 분위기 점수. 5초 캐시."""
    if time.time() - _live["at"] > 5 or _live["data"] is None:
        try:
            _live["data"] = _live_market()
        except Exception as e:
            if _live["data"] is None:
                raise HTTPException(503, f"실시간 정보를 불러오지 못했어요 ({e})")
        _live["at"] = time.time()
    return _live["data"]


@app.get("/api/stock/{code}/intraday")
def intraday(code: str, days: int = 5):
    """최근 days거래일(대략)의 1분봉. 장 시작 전이면 전 거래일까지."""
    days = max(1, min(days, 10))
    try:
        q = realtime.naver_quotes([code]).get(code)
        day = (q or {}).get("traded_at", "")[:10].replace("-", "") or time.strftime("%Y%m%d")
        start = (pd.Timestamp(day) - timedelta(days=days * 7 // 5 + 2)).strftime("%Y%m%d")
        bars, src = realtime.minutes(code, day, start=start)
    except Exception as e:
        raise HTTPException(503, f"분 단위 시세를 불러오지 못했어요 ({e})")
    return {"date": f"{day[:4]}-{day[4:6]}-{day[6:]}", "bars": bars, "quote": q,
            "source": "한국투자증권" if src == "kis" else "네이버 금융"}


# ---------------------------------------------------------------- 뉴스 · 공시

@app.get("/api/news/rank")
def news_rank(size: int = 20):
    """많이 본 뉴스 순위 + 제목에 나온 종목의 오늘 등락률."""
    try:
        items = news.rank_news(live_listing(), min(size, 30))
    except Exception as e:
        raise HTTPException(503, f"뉴스를 불러오지 못했어요 ({e})")
    # AI가 이미 매긴 뉴스면 호재·악재 점수(−2~2)를 붙인다 (여기서는 AI를 새로 부르지 않는다)
    ids = {it["url"]: "r" + "-".join(it["url"].rstrip("/").split("/")[-2:]) for it in items}
    try:
        sc = ai.scores_for(list(ids.values()))
    except Exception:
        sc = {}
    for it in items:
        it["sentiment"] = sc.get(ids[it["url"]])
    return {"items": items, "updated": time.strftime("%H:%M")}


def _name_of(code):
    lst = live_listing()
    hit = lst.loc[lst["code"] == code, "name"]
    return hit.iloc[0] if len(hit) else code


@app.get("/api/news/{code}")
def stock_news(code: str, scope: str = "stock"):
    """scope=stock: 이 종목 뉴스 / group: 같은 그룹 계열사 뉴스 묶음 / industry: 같은 업종 뉴스 묶음"""
    name = _name_of(code)
    try:
        if scope == "group":
            g = news.group_news(code, name, live_listing())
            if g:
                return {"name": name, **g}
        if scope == "industry":
            g = news.industry_news(code, live_listing())
            if g:
                return {"name": name, "group": news.group_of(name), **g}
        return {"name": name, "group": news.group_of(name), "items": news.stock_news(code)}
    except Exception as e:
        raise HTTPException(503, f"뉴스를 불러오지 못했어요 ({e})")


@app.get("/api/disclosure/{code}")
def disclosure(code: str):
    try:
        return {"items": news.disclosures(code)}
    except Exception as e:
        raise HTTPException(503, f"공시를 불러오지 못했어요 ({e})")


# ---------------------------------------------------------------- 날짜별 등락 종목 · 배당

def _live_day():
    try:
        return live_market()["date"]
    except Exception:
        return S.market.index[-1].strftime("%Y-%m-%d")


@app.get("/api/movers")
def movers_view(date: str = "", market: str = "ALL"):
    """그날 오른·보합·내린 종목. date를 비우면 가장 최근 거래일(장중이면 실시간)."""
    live_day = _live_day()
    dates = [d.strftime("%Y-%m-%d") for d in S.market.index[-30:]]
    if live_day > dates[-1]:
        dates = dates[1:] + [live_day]
    day = date or dates[-1]
    try:
        df = movers.for_day(day, live_listing(), live_day)
    except Exception as e:
        raise HTTPException(503, str(e))
    if market in ("KOSPI", "KOSDAQ"):
        df = df[df["market"] == market]

    def pack(g, asc):
        g = g.sort_values(["change_pct", "amount"], ascending=[asc, False])
        return [{"code": x.code, "name": x.name, "market": x.market, "close": r(x.close, 0),
                 "change_pct": r(x.change_pct), "amount": r(x.amount / 1e8, 0)} for x in g.itertuples()]

    groups = {"up": pack(df[df["change_code"] == 1], False), "flat": pack(df[df["change_code"] == 3], False),
              "down": pack(df[df["change_code"] == 2], True)}
    return {"date": day, "dates": dates, "live": day == live_day, "market": market,
            "counts": {k: len(v) for k, v in groups.items()}, "rows": groups}


@app.get("/api/stock/{code}/dividend")
def stock_dividend(code: str):
    """다음 배당기준일(확정/예상)과 최근 배당. 공시를 읽어 6시간 보관."""
    s = dividend.schedule(code)
    if s is None:
        raise HTTPException(503, "배당 정보를 불러오지 못했어요")
    return s


_div_asked = set()


@app.get("/api/quotes")
def quotes_view(codes: str):
    """여러 종목의 지금 시세 + 다음 배당 D-day (관심종목·알림용). 최대 50개."""
    cs = [c for c in codes.split(",") if c][:50]
    try:
        q = realtime.quotes(cs)
    except Exception as e:
        raise HTTPException(503, f"시세를 불러오지 못했어요 ({e})")
    out = []
    for c in cs:
        x = q.get(c)
        if not x:
            continue
        dv = dividend.cached(c)
        if dv is None and c not in _div_asked:  # 처음 보는 종목은 배당 일정을 뒤에서 찾아 둔다 (다음 확인 때 붙는다)
            _div_asked.add(c)
            threading.Thread(target=dividend.schedule, args=(c,), daemon=True).start()
        nd = (dv or {}).get("next")
        out.append({"code": c, "name": x.get("name") or _name_of(c), "price": x["price"], "change": x["change"],
                    "change_pct": x["change_pct"], "open": x.get("status", "OPEN") == "OPEN",
                    "div": {k: nd.get(k) for k in ("d_day", "record", "last_buy", "confirmed")} if nd else None})
    return {"items": out, "time": time.strftime("%H:%M:%S")}


# ---------------------------------------------------------------- 환율

_fx = {"at": 0.0, "data": None}


@app.get("/api/fx")
def fx_view():
    """달러·엔·유로·위안 환율과 오늘 외국인 순매수. 2분 보관."""
    if time.time() - _fx["at"] > 120 or _fx["data"] is None:
        foreign = None
        if S.flows is not None and len(S.flows):
            last = S.flows[S.flows["date"] == S.flows["date"].max()]
            foreign = {"date": S.flows["date"].max().strftime("%Y-%m-%d"), "amount": r(last["foreign"].sum() / 1e8, 0)}
        try:
            _fx["data"] = fx.snapshot(foreign)
        except Exception as e:
            if _fx["data"] is None:
                raise HTTPException(503, f"환율을 불러오지 못했어요 ({e})")
        _fx["at"] = time.time()
    return _fx["data"]


# ---------------------------------------------------------------- 내 주식 위험도
# 과제 DB(sql/kstock.sql)의 '업종 쏠림 위험도' 쿼리와 같은 규칙: 한 업종 비중 70% 이상 높음, 50% 이상 보통

CONC_HIGH, CONC_MID = 70, 50
_sector_cache = {}  # code → (업종 이름, 저장 시각)


def _sector_of(code):
    """종목의 업종 이름. 네이버 업종 분류(코스닥 포함) → KRX 업종 → '기타'. 하루 보관."""
    hit = _sector_cache.get(code)
    if hit and time.time() - hit[1] < 86400:
        return hit[0]
    name = None
    try:
        no = news.industry_of(code)
        if no:
            name = news.industry(no, live_listing())["name"]
    except Exception:
        pass
    if not name:
        name = next((n for n, cs in sectors.state["members"].items() if code in cs), None)
    if name:
        _sector_cache[code] = (name, time.time())
    return name or "기타"


def _market_valuation():
    """코스피 PER·PBR·배당수익률 (마지막 값). 가치 진단의 비교 기준."""
    v = S.valuation
    if v is None or v.empty:
        return None
    x = v.sort_values("date").iloc[-1]
    return {k: r(float(x[k]), 2) for k in ("per", "pbr", "div") if k in x.index and pd.notna(x[k])}


def _assess(values, prices, names, invest_type=None, deep=True):
    """보유 평가금액 {코드: 원}으로 업종 쏠림·포트폴리오 위험·가치 진단·위기 재현을 한꺼번에 계산."""
    by = {}
    for c, v in values.items():
        sec = _sector_of(c)
        by[sec] = by.get(sec, 0) + v
    total = sum(by.values())
    secs = sorted(({"sector": k, "share": r(v / total * 100, 1)} for k, v in by.items()), key=lambda x: -x["share"])
    top = secs[0]
    lv = lambda share: "높음" if share >= CONC_HIGH else "보통" if share >= CONC_MID else "낮음"  # noqa: E731
    level = lv(top["share"])
    message = {
        "높음": f"내 주식의 {top['share']:g}%가 {top['sector']} 업종이에요. 이 업종이 흔들리면 내 주식 전체가 크게 움직여요.",
        "보통": f"{top['sector']} 업종이 {top['share']:g}%로 비중이 큰 편이에요.",
        "낮음": "여러 업종에 고르게 나뉘어 있어요.",
    }[level]
    # 현대 포트폴리오 이론: 위험 숫자, 효율적 투자선 위 내 위치, 함께 움직이는 묶음
    try:
        pf = portfolio.analyze(values, names)
    except Exception as e:
        pf = {"ok": False, "error": str(e)}
    # 업종이 달라도 실제로 함께 움직인 묶음의 비중이 더 크면 그것으로 단계를 정한다
    g = (pf.get("groups") or [None])[0]
    if g:
        g_share = r(g["share"] * 100, 1)
        rank = {"낮음": 0, "보통": 1, "높음": 2}
        if rank[lv(g_share)] > rank[level]:
            level = lv(g_share)
            message = (f"{'·'.join(g['names'][:3])}{' 등' if len(g['names']) > 3 else ''}은(는) 업종이 달라도 최근 1년 함께 움직였어요"
                       f"(상관계수 {portfolio.CORR_LINK} 이상). 이 묶음이 내 주식의 {g_share:g}%예요.")
    warnings = []
    if invest_type == "안정형" and level == "높음":
        warnings.append("안정형으로 고르셨는데, 지금은 한 업종(또는 함께 움직이는 종목)에 많이 몰려 있어요.")
    m = pf.get("metrics") or {}
    if invest_type == "안정형" and (m.get("beta") or 0) >= 1.2:
        warnings.append(f"안정형으로 고르셨는데, 내 주식은 시장보다 {m['beta']:.1f}배 크게 움직여 왔어요(베타).")
    out = {"sectors": secs, "level": level, "message": message, "warnings": warnings, "portfolio": pf, "total": total}
    if deep:
        try:
            out["value"] = portfolio.valuation(values, prices, S.fund_all, names, _market_valuation())
        except Exception as e:
            out["value"] = {"ok": False, "error": str(e)}
        try:
            out["stress"] = portfolio.stress(values, names)
        except Exception as e:  # 전 종목 원본(krx_daily.db)이 없는 배포 서버
            out["stress"] = []
            out["stress_error"] = str(e)
    return out


def _prices_of(codes, fallback):
    try:
        q = realtime.quotes(list(codes))
    except Exception:
        q = {}
    return {c: (q.get(c) or {}).get("price") or fallback.get(c) for c in codes}, q


@app.get("/api/me/risk")
def my_risk(ks_session: str | None = Cookie(None)):
    """시장 분위기 + 내 보유 종목의 업종 쏠림 + 투자성향 + 가치 진단 + 위기 재현. 사고팔라는 말은 하지 않는다."""
    u = user_from_token(ks_session)
    if not u:
        raise HTTPException(401, "로그인이 필요해요")
    live = _live["data"]
    score = live["score"] if live else r(S.idx["score"].iloc[-1], 1)
    out = {"invest_type": u["invest_type"], "market": {"score": score, "band": E.band_of(score)},
           "count": 0, "sectors": [], "level": None, "message": None, "warnings": []}
    hs = list(_holdings_of(u["id"]).values())
    if not hs:
        return out
    prices, q = _prices_of([h["code"] for h in hs], {h["code"]: h["avg_price"] for h in hs})  # 시세를 못 받으면 평균 단가로
    values = {h["code"]: h["qty"] * prices[h["code"]] for h in hs}
    lst = live_listing()
    names = dict(zip(lst["code"], lst["name"]))
    a = _assess(values, prices, names, u["invest_type"])
    total = a.pop("total")
    # 내 보유 목록: 평균 단가 대비 수익률, 오늘 등락, 비중 (값이 큰 순)
    mine = sorted(({"code": h["code"], "name": names.get(h["code"], h["code"]), "qty": h["qty"], "avg": h["avg_price"],
                    "price": prices[h["code"]],
                    "ret_pct": r((prices[h["code"]] / h["avg_price"] - 1) * 100, 2) if h["avg_price"] else None,
                    "today_pct": (q.get(h["code"]) or {}).get("change_pct"), "value": r(values[h["code"]], 0),
                    "share": r(values[h["code"]] / total * 100, 1), "sector": _sector_of(h["code"]), "source": h["source"]}
                   for h in hs), key=lambda x: -x["value"])
    return {**out, **a, "count": len(hs), "holdings": mine}


def _brief(a):
    """담기 전 점검용 요약 숫자."""
    pf, m = a["portfolio"], (a["portfolio"].get("metrics") or {})
    v = a.get("value") or {}
    st = {e["name"]: e.get("mine") for e in a.get("stress", []) if e.get("ok")}
    return {"top_sector": a["sectors"][0], "level": a["level"], "message": a["message"],
            "vol": m.get("vol"), "beta": m.get("beta"), "mdd_1y": m.get("mdd_1y"), "effective_n": m.get("effective_n"),
            "per": (v.get("mine") or {}).get("per"), "pbr": (v.get("mine") or {}).get("pbr"),
            "div": (v.get("mine") or {}).get("div"), "loss_share": v.get("loss_share"), "rich_share": v.get("rich_share"),
            "stress": st}


@app.get("/api/me/whatif")
def my_whatif(code: str, amount: float = 1_000_000, ks_session: str | None = Cookie(None)):
    """담기 전 점검: 지금 내 주식에 이 종목을 amount원어치 더하면 위험·가치 숫자가 어떻게 바뀌는지 미리 계산한다.
    사라는 뜻이 아니라 변화의 크기를 보여 주는 계산이다. 보유 종목이 없으면 그 종목 하나만 담았을 때 숫자."""
    u = user_from_token(ks_session)
    if not u:
        raise HTTPException(401, "로그인이 필요해요")
    if not (10_000 <= amount <= 10_000_000_000):
        raise HTTPException(400, "금액은 1만 원 ~ 100억 원 사이로 넣어 주세요")
    lst = live_listing()
    names = dict(zip(lst["code"], lst["name"]))
    if code not in names:
        raise HTTPException(404, "종목을 찾지 못했어요")
    hs = list(_holdings_of(u["id"]).values())
    prices, _ = _prices_of({h["code"] for h in hs} | {code}, {h["code"]: h["avg_price"] for h in hs})
    if not prices.get(code):
        raise HTTPException(503, "지금 시세를 받지 못했어요")
    before = {h["code"]: h["qty"] * prices[h["code"]] for h in hs}
    after = dict(before)
    after[code] = after.get(code, 0) + amount
    out = {"code": code, "name": names[code], "amount": amount, "price": prices[code],
           "qty": amount / prices[code], "sector": _sector_of(code),
           "after": _brief(_assess(after, prices, names, u["invest_type"])), "before": None}
    if before:
        out["before"] = _brief(_assess(before, prices, names, u["invest_type"]))
        out["share_after"] = r(after[code] / sum(after.values()) * 100, 1)
    return out


# ---------------------------------------------------------------- AI (Claude)
# 원칙: 숫자는 계산식이, AI는 그 숫자를 쉬운 말로 푸는 일과 뉴스 문장 읽기만 한다. 사고팔라는 말은 하지 않는다.

def _eok(v):
    """억 단위 → '+1조 6,970억' / '-2조 195억' (AI가 숫자를 읽기 쉽게)"""
    sign, a = ("+" if v > 0 else "-" if v < 0 else ""), abs(round(v))
    jo, rest = divmod(a, 10000)
    return f"{sign}{jo}조 {rest:,}억" if jo else f"{sign}{rest:,}억"


def _ai_facts():
    """브리핑의 근거가 되는 숫자들. AI는 이 목록에 있는 숫자만 쓸 수 있고, 문장마다 id를 단다."""
    ov = overview()
    lv = _live["data"] or {}
    f = [{"id": "score", "label": "시장 분위기 점수", "value": f"{lv.get('score', ov['score'])}점 ({lv.get('band', ov['band'])}), 어제보다 {ov['change_1d']:+}"}]
    for c in ov["components"]:
        f.append({"id": f"c_{c['key']}", "label": f"분위기 지표: {c['name']} ({c['desc']})", "value": f"{c['score']}점 / 100"})
    k = lv.get("kospi") or ov["kospi"]
    q = lv.get("kosdaq") or ov["kosdaq"]
    f.append({"id": "kospi", "label": "코스피", "value": f"{k['close']:,.2f} ({k['change_pct']:+.2f}%)"})
    f.append({"id": "kosdaq", "label": "코스닥", "value": f"{q['close']:,.2f} ({q['change_pct']:+.2f}%)"})
    b = ov["breadth"]
    f.append({"id": "breadth", "label": "오늘 오른·내린 종목 수", "value": f"오름 {b['up']} / 보합 {b['flat']} / 내림 {b['down']}"})
    if ov.get("flows"):
        t = {k2: sum(x[k2] for x in ov["flows"]) for k2 in ("foreign", "inst", "indiv")}
        f.append({"id": "flows", "label": f"투자자별 순매수 (코스피+코스닥, {ov.get('flows_date')})",
                  "value": f"외국인 {_eok(t['foreign'])}, 기관 {_eok(t['inst'])}, 개인 {_eok(t['indiv'])}"})
    try:
        fx = fx_view()
        usd = next(x for x in fx["items"] if x["key"] == "USD")
        f.append({"id": "usd", "label": "달러/원 환율", "value": f"{usd['price']:,.2f}원 (전날 대비 {usd['change_pct']:+.2f}%, 한 달 {usd['month_pct']:+.2f}%)"})
    except Exception:
        pass
    sec = _sectors_view()
    if sec and sec["rows"]:
        rows = [x for x in sec["rows"] if x["chg_1d"] is not None]
        f.append({"id": "sectors", "label": "코스피 업종 등락 (오늘)",
                  "value": "강한 업종: " + ", ".join(f"{x['name']} {x['chg_1d']:+.1f}%" for x in rows[:2])
                           + " / 약한 업종: " + ", ".join(f"{x['name']} {x['chg_1d']:+.1f}%" for x in rows[-2:])})
    try:
        for i, n in enumerate(news.rank_news(live_listing(), 8)):
            rel = ", ".join(f"{x['name']} {x['change_pct']:+.1f}%" for x in n["related"])
            f.append({"id": f"news{i + 1}", "label": f"많이 본 뉴스 {i + 1}위", "value": n["title"] + (f" (관련: {rel})" if rel else "")})
    except Exception:
        pass
    return f


@app.get("/api/ai/facts")
def ai_facts():
    """AI 브리핑에 넣는 근거 목록 (평가 스크립트·검토용. 공개된 시장 숫자만 있다)."""
    return {"facts": _ai_facts()}


@app.get("/api/ai/status")
def ai_status():
    return {"enabled": ai.enabled(), "provider": ai.PROVIDER, "model": ai.MODEL, "sentiment_model": ai.SENTIMENT_MODEL}


@app.get("/api/ai/briefing")
def ai_briefing():
    """AI 시장 브리핑 3문장. 문장마다 근거 숫자를 붙이고, 사고팔라는 표현이 있는 문장은 버린다. 10분 보관."""
    if not ai.enabled():
        raise HTTPException(503, "AI 키가 설정되지 않았어요")
    try:
        return ai.briefing(_ai_facts())
    except Exception as e:
        raise HTTPException(503, f"AI 브리핑을 만들지 못했어요 ({e})")


@app.get("/api/me/risk/ai")
def my_risk_ai(ks_session: str | None = Cookie(None)):
    """내 보유 종목에 대한 AI 코멘트 3문장. 위험도 계산 숫자만 근거로 쓰고, 비중을 바꾸라거나 사고팔라는 말은 하지 않는다."""
    if not ai.enabled():
        raise HTTPException(503, "AI 키가 설정되지 않았어요")
    d = my_risk(ks_session)
    if not d.get("holdings"):
        raise HTTPException(400, "보유 종목을 먼저 등록해 주세요")
    f = [{"id": "market", "label": "지금 시장 분위기", "value": f"{d['market']['score']}점 ({d['market']['band']})"}]
    for i, h in enumerate(d["holdings"][:8]):
        f.append({"id": f"h{i + 1}", "label": f"보유 {h['name']} ({h['sector']})",
                  "value": f"비중 {h['share']}%, 평균 단가 대비 {h['ret_pct']:+.1f}%, 오늘 {h['today_pct'] or 0:+.2f}%"})
    f.append({"id": "sectors", "label": "업종별 비중", "value": ", ".join(f"{x['sector']} {x['share']}%" for x in d["sectors"][:4])})
    f.append({"id": "level", "label": "쏠림 단계 (가장 큰 업종·묶음 70% 이상 높음, 50% 이상 보통)", "value": f"{d['level']} — {d['message']}"})
    pf = d.get("portfolio") or {}
    if pf.get("ok"):
        m = pf["metrics"]
        f.append({"id": "risk", "label": "최근 1~3년 위험 숫자",
                  "value": f"연 변동성 {m['vol'] * 100:.0f}%, 베타 {m['beta'] or 0:.2f}, 1년 최대 하락 {m['mdd_1y'] * 100:.0f}%, "
                           f"유효 종목 수 {m['effective_n']:.1f}개(실제 {pf['count']}종목), 분산으로 줄어든 위험 {m['diversification'] * 100:.0f}%"})
        if pf.get("groups"):
            f.append({"id": "groups", "label": "함께 움직인 묶음 (상관계수 0.7 이상)",
                      "value": " / ".join(f"{'·'.join(g['names'])} {g['share'] * 100:.0f}%" for g in pf["groups"])})
        if pf.get("risk_vs_min"):
            f.append({"id": "frontier", "label": "효율적 투자선 위 위치", "value": f"같은 종목으로 만들 수 있는 가장 낮은 위험의 {pf['risk_vs_min']:.1f}배"})
    v = d.get("value") or {}
    if v.get("ok"):
        mv, mk = v["mine"], v.get("market") or {}
        f.append({"id": "value", "label": "가치 진단 (보유 종목 합산)",
                  "value": f"PER {mv['per'] or 0:.1f}배(코스피 {mk.get('per') or 0:.1f}배), PBR {mv['pbr'] or 0:.2f}배(코스피 {mk.get('pbr') or 0:.2f}배), "
                           f"적자 종목 비중 {v['loss_share'] * 100:.0f}%"
                           + (f", 자기 지난 10년 PBR 상위 20% 구간 종목 비중 {v['rich_share'] * 100:.0f}%" if v.get("rich_share") is not None else "")})
    st = [e for e in d.get("stress", []) if e.get("ok")][:3]
    if st:
        f.append({"id": "stress", "label": "위기 재현 (지금 비중으로 과거 하락장 고점→저점)",
                  "value": ", ".join(f"{e['name']} 내 주식 {e['mine'] * 100:+.0f}%·코스피 {e['kospi'] * 100:+.0f}%" for e in st)})
    if d.get("invest_type"):
        f.append({"id": "type", "label": "내 투자 성향", "value": d["invest_type"]})
    key = json.dumps([(h["code"], h["qty"]) for h in d["holdings"]]) + str(d.get("invest_type"))
    try:
        return ai.portfolio_comment(f, key)
    except Exception as e:
        raise HTTPException(503, f"AI 코멘트를 만들지 못했어요 ({e})")


@app.get("/api/ai/sentiment")
def ai_sentiment():
    """날짜별 뉴스 감성(평균 −2~2, 건수)과 검증 결과."""
    d = ai.daily().tail(60)
    try:
        v = ai.validate_sentiment()
    except Exception as e:
        v = {"ok": False, "why": str(e)}
    return {"enabled": ai.enabled(), "days": [{"date": i.strftime("%Y-%m-%d"), "mean": r(x["mean"]), "n": int(x["n"])}
                                              for i, x in d.iterrows()], "validation": v}


def _top_codes():
    lst = live_listing()
    return lst.sort_values("marcap", ascending=False)["code"].tolist()


# 30분마다 많이 본 뉴스·시가총액 상위 20종목 뉴스의 감성을 채운다 (키가 있을 때만)
threading.Thread(target=ai.run_collector, args=(_top_codes,), daemon=True).start()


@app.get("/api/chatrooms/hot")
def chat_hot(limit: int = 6, minutes: int = 60):
    """지금 뜨는 주주 채팅방: 최근 minutes분 글 수와 지금 보는 사람 수가 많은 순."""
    since = int(time.time()) - minutes * 60
    with db.connect() as c:
        rows = c.execute(text("select code, count(*) n from chat_messages where created > :s and hidden = 0 "
                              "group by code order by n desc limit 30"), {"s": since}).all()
    lst = live_listing().set_index("code")
    out = []
    for code, n in rows:
        if code not in lst.index:
            continue
        x = lst.loc[code]
        out.append({"code": code, "name": x["name"], "change_pct": r(x["change_pct"]), "per_min": r(n / minutes, 1),
                    "messages": int(n), "viewers": hub.viewers(code)})
    out.sort(key=lambda x: (x["viewers"], x["messages"]), reverse=True)
    return {"items": out[:limit], "minutes": minutes}


@app.get("/api/fx/{key}")
def fx_detail(key: str, k: int = 1):
    """환율 상세: 지금 고시 값, 오늘 k분 봉, 최근 10년 일봉, 52주 최고·최저."""
    key = key.upper()
    if key not in fx.NAVER_CODE:
        raise HTTPException(404, "USD·JPY·EUR·CNY 중에서 골라 주세요")
    try:
        now = fx.live(key)
        intra = fx.intraday(key, max(1, min(k, 60)))
    except Exception as e:
        now, intra = None, {"bars": [], "prev_close": None, "error": str(e)}
    days = fx.daily(key)
    last = days[-252:]
    return {"key": key, "live": now, "intraday": intra, "daily": days,
            "high52": max(x["c"] for x in last), "low52": min(x["c"] for x in last),
            "month_pct": r((days[-1]["c"] / days[-22]["c"] - 1) * 100), "year_pct": r((days[-1]["c"] / days[-252]["c"] - 1) * 100)}


@app.get("/api/fx-live")
def fx_live_all():
    """네 통화의 지금 고시 값 (환율 화면 목록용, 10초 보관)."""
    out = []
    for key in fx.NAVER_CODE:
        try:
            out.append(fx.live(key))
        except Exception:
            pass
    return {"items": out}


@app.get("/api/live/source")
def live_source():
    return {"source": realtime.source_name(), "rooms": {c: hub.viewers(c) for c in hub.rooms if hub.viewers(c)}}


# ---------------------------------------------------------------- 갱신

@app.post("/api/refresh")
def refresh(ks_session: str | None = Cookie(None)):
    """데이터 다시 받기(약 2분, KRX 요청이 많다). 관리자만."""
    _require_admin(ks_session)
    if S.refreshing:
        return {"status": "running"}

    def job():
        S.refreshing = True
        try:
            pipeline.main()
            S.load()
        finally:
            S.refreshing = False

    threading.Thread(target=job, daemon=True).start()
    return {"status": "started"}


@app.get("/api/status")
def status():
    return {"refreshing": S.refreshing, "asof": S.idx.index[-1].strftime("%Y-%m-%d")}


# ---------------------------------------------------------------- 화면 (배포용)
# `npm run build`로 만든 dist/가 있으면 이 서버 하나가 화면까지 같이 보낸다 (개발 중에는 Vite 5280이 화면을 맡는다).
# API·웹소켓 경로를 모두 등록한 뒤에 붙여야 /api 요청을 가로채지 않는다.
_DIST = Path(__file__).resolve().parent.parent / "dist"
if _DIST.is_dir():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="web")
