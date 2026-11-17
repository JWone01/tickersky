"""뉴스 · 공시 (네이버 금융 모바일, 비공식 경로).

- 종목 뉴스, 같은 그룹 계열사 뉴스 묶음(SK, LG, 삼성 …), 같은 업종 뉴스 묶음(네이버 업종 분류), 공시
- 많이 본 뉴스(네이버 증권 조회수 순위) + 제목에 나온 종목 찾기
"""
import html
import re
import time
from concurrent.futures import ThreadPoolExecutor

import requests

UA = {"User-Agent": "Mozilla/5.0 (K-Sentiment learning project)"}
API = "https://m.stock.naver.com/api"

# 그룹: 이름이 이 말로 시작하면 계열사로 본다. (현대차그룹처럼 접두어가 겹치는 경우는 이름을 직접 적는다)
GROUPS = {
    "SK": {"prefix": ["SK"]},
    "LG": {"prefix": ["LG"]},
    "삼성": {"prefix": ["삼성"]},
    "현대차": {"names": ["현대차", "기아", "현대모비스", "현대글로비스", "현대건설", "현대위아", "현대오토에버",
                       "현대로템", "현대제철", "현대비앤지스틸", "이노션"]},
    "HD현대": {"prefix": ["HD"]},
    "한화": {"prefix": ["한화"]},
    "롯데": {"prefix": ["롯데"]},
    "CJ": {"prefix": ["CJ"]},
    "GS": {"prefix": ["GS"]},
    "포스코": {"prefix": ["POSCO", "포스코"]},
    "카카오": {"prefix": ["카카오"]},
    "두산": {"prefix": ["두산"]},
    "LS": {"prefix": ["LS"]},
    "신세계": {"prefix": ["신세계", "이마트"]},
    "효성": {"prefix": ["효성"]},
    "코오롱": {"prefix": ["코오롱"]},
    "한진": {"names": ["한진칼", "대한항공", "한진", "진에어"]},
    "KT": {"prefix": ["KT"]},
    "셀트리온": {"prefix": ["셀트리온"]},
    "에코프로": {"prefix": ["에코프로"]},
}
# 이름은 같지만 그 그룹 계열사가 아닌 회사 (지분 관계 기준으로 확인한 것만)
EXCLUDE = {
    "SK": ["SK증권"],  # 2018년 SK그룹에서 분리
    "삼성": ["삼성제약", "삼성공조", "삼성출판사"],
    "HD현대": ["HDC", "HDC랩스", "HDC현대EP"],  # HDC그룹
    "롯데": ["롯데관광개발", "롯데손해보험"],  # 별도 회사 / 2019년 매각
    "GS": ["GST"],
    "LS": ["LS증권"],  # 옛 이베스트투자증권, LS그룹 아님
    "효성": ["효성오앤비"],
    "KT": ["KT&G"],  # 옛 한국담배인삼공사, KT그룹 아님
}
MAX_AFFILIATES = 10

# 뉴스 제목에서 자주 쓰는 줄임말 (긴 말부터 찾는다)
ALIASES = {"삼전닉스": ["삼성전자", "SK하이닉스"], "SK하닉": ["SK하이닉스"], "하이닉스": ["SK하이닉스"],
           "하닉": ["SK하이닉스"], "삼전": ["삼성전자"], "LG엔솔": ["LG에너지솔루션"], "엔솔": ["LG에너지솔루션"],
           "현차": ["현대차"], "삼바": ["삼성바이오로직스"], "포홀": ["POSCO홀딩스"]}

_cache = {}


def _cached(key, ttl, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    try:
        val = fn()
    except Exception:
        if hit:
            return hit[1]
        raise
    _cache[key] = (time.time(), val)
    return val


def _get(path, **params):
    res = requests.get(f"{API}{path}", params=params, headers=UA, timeout=6)
    res.raise_for_status()
    return res.json()


def _ts(dt):
    """'202611171402' 또는 '20261116205216' → '2026-11-17 14:02'"""
    dt = re.sub(r"\D", "", dt or "")
    return f"{dt[:4]}-{dt[4:6]}-{dt[6:8]} {dt[8:10]}:{dt[10:12]}" if len(dt) >= 12 else None


# ---------------------------------------------------------------- 종목 · 그룹

def group_of(name):
    for g, rule in GROUPS.items():
        if name in EXCLUDE.get(g, []):
            continue
        if name in rule.get("names", []) or any(name.startswith(p) for p in rule.get("prefix", [])):
            return g
    return None


def affiliates(group, listing):
    """그룹 계열사 (시가총액 큰 순, 최대 MAX_AFFILIATES개). listing: code·name·marcap DataFrame"""
    rule = GROUPS[group]
    mask = listing["name"].isin(rule.get("names", []))
    for p in rule.get("prefix", []):
        mask |= listing["name"].str.startswith(p)
    mask &= ~listing["name"].isin(EXCLUDE.get(group, []))
    return listing[mask].nlargest(MAX_AFFILIATES, "marcap")[["code", "name"]].to_dict("records")


def stock_news(code, size=20):
    def load():
        items = []
        for g in _get(f"/news/stock/{code}", pageSize=size, page=1):
            for x in g.get("items", []):
                items.append({
                    "id": x["id"], "title": html.unescape(x.get("titleFull") or x.get("title") or ""), "office": x.get("officeName"),
                    "time": _ts(x.get("datetime")), "summary": html.unescape(x.get("body") or "")[:120],
                    "url": x.get("mobileNewsUrl") or f"https://n.news.naver.com/mnews/article/{x['officeId']}/{x['articleId']}",
                })
        return items
    return _cached(("news", code), 60, load)


def _merge(comps):
    """회사 목록의 뉴스를 모아 최신순으로. 같은 기사는 하나로 합치고 관련 회사를 모두 붙인다."""
    with ThreadPoolExecutor(6) as ex:
        results = list(ex.map(lambda c: (c, _safe(stock_news, c["code"], 10)), comps))
    merged = {}
    for comp, items in results:
        for it in items or []:
            m = merged.setdefault(it["id"], {**it, "companies": []})
            if comp["name"] not in [c["name"] for c in m["companies"]]:
                m["companies"].append({"code": comp["code"], "name": comp["name"]})
    return sorted(merged.values(), key=lambda x: x["time"] or "", reverse=True)[:50]


def group_news(code, name, listing):
    """같은 그룹 계열사 뉴스 묶음."""
    group = group_of(name)
    if not group:
        return None
    comps = affiliates(group, listing)
    return {"group": group, "companies": comps, "items": _merge(comps)}


# ---------------------------------------------------------------- 업종 (네이버 업종 분류 79개, 코스닥 포함)

def industry_of(code):
    """종목의 네이버 업종 번호. 하루 보관."""
    return _cached(("ind_of", code), 86400, lambda: _get(f"/stock/{code}/integration").get("industryCode"))


def industry(no, listing):
    """업종 이름·등락과 소속 종목(시가총액 큰 순)."""
    def load():
        first = _get(f"/stocks/industry/{no}", page=1, pageSize=100)
        stocks = first["stocks"]
        if first.get("totalCount", 0) > 100:
            stocks += _get(f"/stocks/industry/{no}", page=2, pageSize=100)["stocks"]
        return first["groupInfo"], [x["itemCode"] for x in stocks]
    info, codes = _cached(("ind", no), 120, load)
    members = listing[listing["code"].isin(codes)].sort_values("marcap", ascending=False)
    return {"no": no, "name": info["name"], "change_pct": float(info["changeRate"]),
            "up": info["riseCount"], "down": info["fallCount"], "flat": info["steadyCount"],
            "count": info["totalCount"], "members": members[["code", "name"]].to_dict("records")}


def industry_news(code, listing):
    """같은 업종 시가총액 상위 회사들의 뉴스 묶음."""
    no = industry_of(code)
    if not no:
        return None
    ind = industry(no, listing)
    comps = ind["members"][:MAX_AFFILIATES]
    if not any(c["code"] == code for c in comps):  # 이 종목은 작아도 늘 넣는다
        comps = comps[:MAX_AFFILIATES - 1] + [c for c in ind["members"] if c["code"] == code]
    return {"industry": {k: v for k, v in ind.items() if k != "members"}, "companies": comps, "items": _merge(comps)}


def _safe(fn, *a):
    try:
        return fn(*a)
    except Exception:
        return []


def disclosures(code, size=20):
    def load():
        return [{"id": x["disclosureId"], "title": html.unescape(x["title"]), "time": _ts(x.get("datetime")),
                 "author": x.get("author"),
                 "url": f"https://m.stock.naver.com/domestic/stock/{code}/disclosure/{x['disclosureId']}"}
                for x in _get(f"/stock/{code}/disclosure", pageSize=size, page=1)]
    return _cached(("disc", code), 120, load)


# ---------------------------------------------------------------- 많이 본 뉴스

def _find_stocks(title, names):
    """제목에 나온 종목 이름과 줄임말을 긴 말부터 찾는다('SK하닉'을 'SK'로 잘못 세지 않도록). 최대 3개."""
    words = sorted([(n, [n]) for n in names] + list(ALIASES.items()), key=lambda x: len(x[0]), reverse=True)
    found, rest = [], title
    for word, real in words:
        if word in rest:
            found += [r for r in real if r not in found]
            rest = rest.replace(word, " ")
    return found[:3]


def rank_news(listing, size=20):
    """네이버 증권 '많이 본 뉴스' 순위. 제목에 나온 종목과 그 종목의 오늘 등락률을 붙인다."""
    raw = _cached("rank", 120, lambda: _get("/news/list", category="ranknews", pageSize=30, page=1))
    by_name = listing.set_index("name")
    names = sorted((n for n in by_name.index if isinstance(n, str) and len(n) >= 2), key=len, reverse=True)
    out = []
    for i, x in enumerate(raw[:size]):
        title = html.unescape(x.get("tit", ""))
        related = []
        for n in _find_stocks(title, names):
            if n in by_name.index:
                row = by_name.loc[n]
                row = row.iloc[0] if getattr(row, "ndim", 1) > 1 else row
                related.append({"code": row["code"], "name": n, "change_pct": float(row["change_pct"])})
        out.append({
            "rank": i + 1, "title": title, "office": x.get("ohnm"), "time": _ts(x.get("dt")),
            "summary": html.unescape(x.get("subcontent") or "")[:140], "thumb": x.get("thumbUrl"),
            "url": f"https://n.news.naver.com/mnews/article/{x.get('oid')}/{x.get('aid')}",
            "related": related,
        })
    return out
