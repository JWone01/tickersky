"""종목 API: 시세판·관심종목 시세, 종목 상세·투자매력도·순위, 1분봉, 뉴스·공시, 배당 일정."""
from datetime import timedelta
import threading
import time

import FinanceDataReader as fdr
import numpy as np
import pandas as pd
from fastapi import APIRouter
from fastapi import HTTPException

from .. import ai, dividend, news, realtime
from ..community import hub
from ..state import live_listing, r, S

router = APIRouter()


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


@router.get("/api/board")
def board_view(market: str = "ALL", q: str = "", sort: str = "marcap", limit: int = 100, codes: str = ""):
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


@router.get("/api/stock/{code}")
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


@router.get("/api/picks")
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


@router.get("/api/rank/attract")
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


@router.get("/api/stock/{code}/intraday")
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

@router.get("/api/news/rank")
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


@router.get("/api/news/{code}")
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


@router.get("/api/disclosure/{code}")
def disclosure(code: str):
    try:
        return {"items": news.disclosures(code)}
    except Exception as e:
        raise HTTPException(503, f"공시를 불러오지 못했어요 ({e})")


@router.get("/api/stock/{code}/dividend")
def stock_dividend(code: str):
    """다음 배당기준일(확정/예상)과 최근 배당. 공시를 읽어 6시간 보관."""
    s = dividend.schedule(code)
    if s is None:
        raise HTTPException(503, "배당 정보를 불러오지 못했어요")
    return s


_div_asked = set()


@router.get("/api/quotes")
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


@router.get("/api/live/source")
def live_source():
    return {"source": realtime.source_name(), "rooms": {c: hub.viewers(c) for c in hub.rooms if hub.viewers(c)}}
