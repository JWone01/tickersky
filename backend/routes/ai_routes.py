"""AI API: 시장 브리핑, 보유 종목 코멘트, 뉴스 감성. 숫자는 계산식이, AI는 근거를 붙여 쉬운 말로 풀기만 한다."""
import json
import threading
import time

from fastapi import APIRouter
from fastapi import Cookie, HTTPException

from .. import ai, news
from ..state import _live, live_listing, r
from .fx import fx_view
from .market import _sectors_view, overview
from .mine import demo_risk, my_risk

router = APIRouter()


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


@router.get("/api/ai/facts")
def ai_facts():
    """AI 브리핑에 넣는 근거 목록 (평가 스크립트·검토용. 공개된 시장 숫자만 있다)."""
    return {"facts": _ai_facts()}


@router.get("/api/ai/status")
def ai_status():
    return {"enabled": ai.enabled(), "provider": ai.PROVIDER, "model": ai.MODEL, "sentiment_model": ai.SENTIMENT_MODEL}


@router.get("/api/ai/briefing")
def ai_briefing():
    """AI 시장 브리핑 3문장. 문장마다 근거 숫자를 붙이고, 사고팔라는 표현이 있는 문장은 버린다. 10분 보관."""
    if not ai.enabled():
        raise HTTPException(503, "AI 키가 설정되지 않았어요")
    try:
        return ai.briefing(_ai_facts())
    except Exception as e:
        raise HTTPException(503, f"AI 브리핑을 만들지 못했어요 ({e})")


@router.get("/api/me/risk/ai")
def my_risk_ai(ks_session: str | None = Cookie(None)):
    """내 보유 종목에 대한 AI 코멘트 3문장. 위험도 계산 숫자만 근거로 쓰고, 비중을 바꾸라거나 사고팔라는 말은 하지 않는다."""
    if not ai.enabled():
        raise HTTPException(503, "AI 키가 설정되지 않았어요")
    d = my_risk(ks_session)
    if not d.get("holdings"):
        raise HTTPException(400, "보유 종목을 먼저 등록해 주세요")
    key = json.dumps([(h["code"], h["qty"]) for h in d["holdings"]]) + str(d.get("invest_type"))
    return _pf_comment(d, key)


@router.get("/api/demo/risk/ai")
def demo_risk_ai():
    """예시 포트폴리오 AI 코멘트 (로그인 없이). 하루 한 번만 새로 만들어 무료 한도를 아낀다."""
    if not ai.enabled():
        raise HTTPException(503, "AI 키가 설정되지 않았어요")
    d = demo_risk()
    if not d.get("holdings"):
        raise HTTPException(503, "지금 시세를 받지 못했어요")
    return _pf_comment(d, "demo:" + time.strftime("%Y-%m-%d"), ttl=6 * 3600)


def pf_facts(d):
    """내 주식 화면 숫자 → AI에게 줄 근거 목록 (id·이름·값). AI 문장은 이 id를 근거로 달아야 남는다."""
    f = [{"id": "market", "label": "지금 시장 분위기", "value": f"{d['market']['score']}점 ({d['market']['band']})"}]
    hs = d["holdings"]
    up = [h["name"] for h in hs if (h["ret_pct"] or 0) > 0]
    down = [h["name"] for h in hs if (h["ret_pct"] or 0) < 0]
    cost = sum(h["qty"] * h["avg"] for h in hs)
    val = sum(h["value"] for h in hs)
    f.append({"id": "total", "label": "전체 수익 (평균 단가 대비)",
              "value": f"전체 {(val / cost - 1) * 100 if cost else 0:+.1f}%, 이익 {len(up)}종목"
                       + (f", 손실 {len(down)}종목({'·'.join(down[:4])})" if down else ", 손실 종목 없음")})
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
        tr = m.get("top_risk")
        if tr:
            f.append({"id": "riskshare", "label": "위험 기여도 (전체 오르내림 중 차지하는 몫, 최근 1~3년)",
                      "value": f"{tr['name']} 비중 {tr['weight'] * 100:.0f}% → 위험 몫 {tr['risk_share'] * 100:.0f}%; "
                               + ", ".join(f"{s['name']} {s['weight'] * 100:.0f}%→{s['risk_share'] * 100:.0f}%"
                                           for s in sorted(pf["stocks"], key=lambda s: -s["risk_share"])[:5])})
        if m.get("effective_bets") is not None:
            f.append({"id": "bets", "label": "실질 분산 종목 수 (함께 움직이는 종목을 하나로 친 수)",
                      "value": f"{m['effective_bets']:.1f}개 (실제 {pf['count']}종목)"})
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
    return f


def _pf_comment(d, key, ttl=600):
    try:
        return ai.portfolio_comment(pf_facts(d), key, ttl=ttl)
    except Exception as e:
        raise HTTPException(503, f"AI 코멘트를 만들지 못했어요 ({e})")


@router.get("/api/ai/sentiment")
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
