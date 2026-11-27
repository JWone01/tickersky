"""내 주식 API: 위험도(업종 쏠림·포트폴리오 이론·가치 진단·위기 재현)와 담기 전 점검. 사고팔라는 말은 하지 않는다."""
import time

import pandas as pd
from fastapi import APIRouter
from fastapi import Cookie, HTTPException

from .. import engine as E, news, portfolio, realtime, sectors
from ..community import _holdings_of, user_from_token
from ..state import _live, live_listing, r, S

router = APIRouter()


# ---------------------------------------------------------------- 내 주식 위험도
# 업종 쏠림 위험도: 한 업종 비중 70% 이상 높음, 50% 이상 보통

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


# ---------------------------------------------------------------- 예시 포트폴리오 (로그인 없이 체험)
# 처음 온 사람이 가입·입력 없이 진단 전체를 볼 수 있게 하는 가상의 보유 목록. 종목을 고른 이유는 '흔한 개인 투자자
# 조합'(반도체 쏠림 + 대형주 몇 개)일 뿐 추천이 아니다. 금액(원)과 평균 단가 비율(지금 가격 대비)로 정해 두고
# 수량·평균 단가는 그날 가격으로 계산한다.
DEMO_HOLDINGS = [  # (코드, 금액, 평균 단가 ÷ 지금 가격)
    ("005930", 12_000_000, 0.80), ("000660", 8_000_000, 0.70), ("035420", 4_000_000, 1.15),
    ("005380", 3_000_000, 0.95), ("105560", 2_000_000, 0.85), ("068270", 1_000_000, 1.10),
]


def demo_holdings():
    prices, _ = _prices_of([c for c, _, _ in DEMO_HOLDINGS], {})
    out = {}
    for c, amt, k in DEMO_HOLDINGS:
        p = prices.get(c)
        if p:
            out[c] = {"code": c, "qty": max(1, round(amt / p)), "avg_price": round(p * k, -1) or p, "source": "demo"}
    return out


def _risk_view(hs, invest_type):
    """보유 목록(list of {code, qty, avg_price, source})으로 내 주식 화면 전체 숫자를 만든다."""
    live = _live["data"]
    score = live["score"] if live else r(S.idx["score"].iloc[-1], 1)
    out = {"invest_type": invest_type, "market": {"score": score, "band": E.band_of(score)},
           "count": 0, "sectors": [], "level": None, "message": None, "warnings": []}
    if not hs:
        return out
    prices, q = _prices_of([h["code"] for h in hs], {h["code"]: h["avg_price"] for h in hs})  # 시세를 못 받으면 평균 단가로
    values = {h["code"]: h["qty"] * prices[h["code"]] for h in hs}
    lst = live_listing()
    names = dict(zip(lst["code"], lst["name"]))
    a = _assess(values, prices, names, invest_type)
    total = a.pop("total")
    # 내 보유 목록: 평균 단가 대비 수익률, 오늘 등락, 비중 (값이 큰 순)
    mine = sorted(({"code": h["code"], "name": names.get(h["code"], h["code"]), "qty": h["qty"], "avg": h["avg_price"],
                    "price": prices[h["code"]],
                    "ret_pct": r((prices[h["code"]] / h["avg_price"] - 1) * 100, 2) if h["avg_price"] else None,
                    "today_pct": (q.get(h["code"]) or {}).get("change_pct"), "value": r(values[h["code"]], 0),
                    "share": r(values[h["code"]] / total * 100, 1), "sector": _sector_of(h["code"]), "source": h["source"]}
                   for h in hs), key=lambda x: -x["value"])
    return {**out, **a, "count": len(hs), "holdings": mine}


@router.get("/api/me/risk")
def my_risk(ks_session: str | None = Cookie(None)):
    """시장 분위기 + 내 보유 종목의 업종 쏠림 + 투자성향 + 가치 진단 + 위기 재현. 사고팔라는 말은 하지 않는다."""
    u = user_from_token(ks_session)
    if not u:
        raise HTTPException(401, "로그인이 필요해요")
    return _risk_view(list(_holdings_of(u["id"]).values()), u["invest_type"])


_demo_cache = {"at": 0.0, "data": None}


@router.get("/api/demo/risk")
def demo_risk():
    """예시 포트폴리오로 본 내 주식 화면 (로그인 없이). 계산이 무거워 1분 보관한다."""
    if time.time() - _demo_cache["at"] > 60 or _demo_cache["data"] is None:
        _demo_cache["data"] = {**_risk_view(list(demo_holdings().values()), None), "demo": True}
        _demo_cache["at"] = time.time()
    return _demo_cache["data"]


def _brief(a):
    """담기 전 점검용 요약 숫자."""
    m = a["portfolio"].get("metrics") or {}
    v = a.get("value") or {}
    st = {e["name"]: e.get("mine") for e in a.get("stress", []) if e.get("ok")}
    return {"top_sector": a["sectors"][0], "level": a["level"], "message": a["message"],
            "vol": m.get("vol"), "beta": m.get("beta"), "mdd_1y": m.get("mdd_1y"), "effective_n": m.get("effective_n"),
            "effective_bets": m.get("effective_bets"),
            "per": (v.get("mine") or {}).get("per"), "pbr": (v.get("mine") or {}).get("pbr"),
            "div": (v.get("mine") or {}).get("div"), "loss_share": v.get("loss_share"), "rich_share": v.get("rich_share"),
            "stress": st}


@router.get("/api/me/whatif")
def my_whatif(code: str, amount: float = 1_000_000, ks_session: str | None = Cookie(None)):
    """담기 전 점검: 지금 내 주식에 이 종목을 amount원어치 더하면 위험·가치 숫자가 어떻게 바뀌는지 미리 계산한다.
    사라는 뜻이 아니라 변화의 크기를 보여 주는 계산이다. 보유 종목이 없으면 그 종목 하나만 담았을 때 숫자."""
    u = user_from_token(ks_session)
    if not u:
        raise HTTPException(401, "로그인이 필요해요")
    return _whatif(list(_holdings_of(u["id"]).values()), u["invest_type"], code, amount)


@router.get("/api/demo/whatif")
def demo_whatif(code: str, amount: float = 1_000_000):
    """예시 포트폴리오에 더해 보는 담기 전 점검 (로그인 없이)."""
    return {**_whatif(list(demo_holdings().values()), None, code, amount), "demo": True}


def _whatif(hs, invest_type, code, amount):
    if not (10_000 <= amount <= 10_000_000_000):
        raise HTTPException(400, "금액은 1만 원 ~ 100억 원 사이로 넣어 주세요")
    lst = live_listing()
    names = dict(zip(lst["code"], lst["name"]))
    if code not in names:
        raise HTTPException(404, "종목을 찾지 못했어요")
    prices, _ = _prices_of({h["code"] for h in hs} | {code}, {h["code"]: h["avg_price"] for h in hs})
    if not prices.get(code):
        raise HTTPException(503, "지금 시세를 받지 못했어요")
    before = {h["code"]: h["qty"] * prices[h["code"]] for h in hs}
    after = dict(before)
    after[code] = after.get(code, 0) + amount
    out = {"code": code, "name": names[code], "amount": amount, "price": prices[code],
           "qty": amount / prices[code], "sector": _sector_of(code),
           "after": _brief(_assess(after, prices, names, invest_type)), "before": None}
    if before:
        out["before"] = _brief(_assess(before, prices, names, invest_type))
        out["share_after"] = r(after[code] / sum(after.values()) * 100, 1)
    return out
