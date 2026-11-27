"""시장 API: 홈 요약·브리핑 근거, 분위기 추이·비슷했던 과거·과거 검증, KRX 보강 카드(수급·가격 수준·업종·공매도), 장중 점수, 날짜별 오른·내린 종목, 지금 뜨는 채팅방."""
import time

import pandas as pd
from fastapi import APIRouter
from fastapi import HTTPException
from sqlalchemy import text

from .. import engine as E, movers, sectors
from ..community import hub
from ..db import engine as db
from ..state import _live, _live_market, live_listing, r, S

router = APIRouter()


# ---------------------------------------------------------------- 브리핑

@router.get("/api/overview")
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


@router.get("/api/history")
def history(days: int = 750):
    idx = S.idx.iloc[-days:]
    k = S.market["kospi_close"].reindex(idx.index)
    return {"dates": [d.strftime("%Y-%m-%d") for d in idx.index],
            "score": [r(x, 1) for x in idx["score"]], "kospi": [r(x) for x in k]}


@router.get("/api/analogs")
def analogs():
    return {"today": S.idx.index[-1].strftime("%Y-%m-%d"), "items": S.analogs}


@router.get("/api/backtest")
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


@router.get("/api/sectors/{name}")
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


@router.get("/api/extras")
def extras():
    """KRX 계정이 있을 때만 채워지는 참고 정보. 없는 항목은 null."""
    return {"flows": _flows_view(), "valuation": _valuation_view(),
            "sectors": _sectors_view(), "shorting": _shorting_view()}


@router.get("/api/validation/attract")
def validation_attract():
    """투자매력도 과거 검증: 매달 말 점수 5묶음의 다음 달 수익률 (판정 기준은 결과를 보기 전에 정함)."""
    from .. import validate_attract
    v = validate_attract.load()
    if not v:
        raise HTTPException(404, "아직 검증 결과가 없어요 (python -m backend.validate_attract run)")
    return v


@router.get("/api/validation")
def validation():
    """기존 지수와 새 지수(CNN 구조 참고)의 동행 타당성·사건 확인·예측 검증, 시장 폭 오차, 환율 교차검증."""
    if not S.validation:
        raise HTTPException(404, "아직 검증 결과가 없어요 (python -m backend.validate_index)")
    names = {k: n for k, n, *_ in E.SIGNALS_V2}
    return {**S.validation, "version": S.version, "signals_v2": [{"key": k, "name": n, "desc": d} for k, n, d, _ in E.SIGNALS_V2],
            "names_v2": names}


@router.get("/api/live/market")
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


# ---------------------------------------------------------------- 날짜별 등락 종목 · 배당

def _live_day():
    try:
        return live_market()["date"]
    except Exception:
        return S.market.index[-1].strftime("%Y-%m-%d")


@router.get("/api/movers")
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


@router.get("/api/chatrooms/hot")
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
