"""배당 일정: 공시에서 배당기준일·1주당 배당금·지급일을 읽고, 다음 기준일을 찾는다.

읽는 공시 (네이버 금융 공시 본문)
- '현금ㆍ현물 배당 결정'                      → 배당기준일, 1주당 배당금(보통주), 지급 예정일, 배당구분
- '현금ㆍ현물배당을 위한 주주명부폐쇄(기준일) 결정' → 기준일
- '주주명부폐쇄기간 또는 기준일 설정'           → 설정 사유에 '배당'이 있을 때만 기준일
  ('자회사의 주요경영사항'은 자회사 배당이라 뺀다)

다음 기준일
- 확정: 오늘 이후 기준일이 적힌 공시가 있으면 그 날짜
- 예상: 없으면 지난 기준일로 짐작한다. 1년 전 같은 날, 최근 13개월 기준일이 3번 이상이면(분기배당) 마지막 기준일 + 3개월.
  월말 기준일은 월말로 맞춘다(9/30 + 3개월 → 12/31). 회사가 날짜를 바꾸면 틀릴 수 있다.
- 배당을 받으려면 기준일에 주주여야 하고, 결제가 2영업일 걸리므로 기준일 2영업일 전까지 산 주식이 해당된다.
  기준일이 주말이면 그 전 마지막 영업일을 기준으로 2영업일 전이다.
  영업일은 주말만 뺀다(공휴일은 반영하지 않음).
"""
import calendar
import html
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

import requests

UA = {"User-Agent": "Mozilla/5.0 (K-Sentiment learning project)"}
API = "https://m.stock.naver.com/api/stock"
LOOKBACK_DAYS = 430  # 약 14개월
_cache = {}


def _text(code, did):
    res = requests.get(f"{API}/{code}/disclosure/{did}", headers=UA, timeout=6)
    res.raise_for_status()
    c = res.json()["disclosure"]["contents"]
    t = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " | ", c)))
    return re.sub(r"(\|\s*)+", "| ", t)


def _date(pattern, t):
    m = re.search(pattern, t)
    return date.fromisoformat(m.group(1)) if m else None


def _parse(kind, t):
    if kind == "decision":
        per = re.search(r"1주당 배당금\(원\) \| 보통주식 \| ([\d,]+)", t)
        sort = re.search(r"배당구분 \| ([^|]+?) \|", t)
        return {"record": _date(r"배당기준일 \| (\d{4}-\d{2}-\d{2})", t),
                "per_share": int(per.group(1).replace(",", "")) if per else None,
                "pay": _date(r"지급 ?예정일자 \| (\d{4}-\d{2}-\d{2})", t),
                "kind": sort.group(1).strip() if sort else None}
    if kind == "setting" and "배당" not in (re.search(r"설정사유 \| ([^|]+)", t) or [""])[0]:
        return None
    return {"record": _date(r"(?<!배당)기준일 \| (\d{4}-\d{2}-\d{2})", t)}


def _kind(title):
    if "자회사" in title:
        return None
    if re.search(r"배당 ?결정", title) and "명부" not in title:
        return "decision"
    if "배당을 위한 주주명부폐쇄" in title:
        return "record"
    if "주주명부폐쇄기간 또는 기준일 설정" in title:
        return "setting"
    return None


def _business_days_before(d, n):
    while n:
        d -= timedelta(days=1)
        if d.weekday() < 5:
            n -= 1
    return d


def _buy_dates(record):
    """(배당 받으려면 이날까지 사야 하는 날, 배당락일). 기준일이 주말이면 그 전 금요일을 기준으로 센다
    (토요일 기준일 → 수요일까지 산 주식)."""
    settle = record
    while settle.weekday() >= 5:
        settle -= timedelta(days=1)
    return _business_days_before(settle, 2), _business_days_before(settle, 1)


def _add_months(d, k):
    y, m = divmod(d.month - 1 + k, 12)
    y, m = d.year + y, m + 1
    last = calendar.monthrange(y, m)[1]
    is_end = d.day == calendar.monthrange(d.year, d.month)[1]
    return date(y, m, last if is_end else min(d.day, last))


def _load(code):
    today = date.today()
    since = today - timedelta(days=LOOKBACK_DAYS)
    items = []
    for page in (1, 2):
        res = requests.get(f"{API}/{code}/disclosure", params={"pageSize": 100, "page": page}, headers=UA, timeout=6)
        res.raise_for_status()
        rows = res.json()
        items += rows
        if not rows or rows[-1]["datetime"][:10] < since.isoformat():
            break
    picked = [(x, _kind(x["title"])) for x in items if x["datetime"][:10] >= since.isoformat()]
    picked = [(x, k) for x, k in picked if k][:16]

    def detail(pair):
        x, k = pair
        try:
            p = _parse(k, _text(code, x["disclosureId"]))
        except Exception:
            return None
        if not p or not p.get("record"):
            return None
        return {**p, "source": k, "announced": x["datetime"][:10], "title": x["title"]}

    with ThreadPoolExecutor(4) as ex:
        found = [r for r in ex.map(detail, picked) if r]

    # 기준일마다 하나로 합친다 (배당 결정 공시의 금액·지급일을 우선)
    by_date = {}
    for r in sorted(found, key=lambda r: r["announced"]):  # 오래된 것부터, 정정 공시가 뒤에 덮어쓴다
        cur = by_date.setdefault(r["record"], {"record": r["record"], "per_share": None, "pay": None, "kind": None})
        for k in ("per_share", "pay", "kind"):
            if r.get(k):
                cur[k] = r[k]
    records = sorted(by_date.values(), key=lambda r: r["record"])

    future = [r for r in records if r["record"] >= today]
    past = [r for r in records if r["record"] < today]
    nxt = None
    if future:
        nxt = {**future[0], "confirmed": True}
    elif past:
        cands = [_add_months(r["record"], 12) for r in past]
        recent = [r for r in past if r["record"] >= today - timedelta(days=395)]
        if len(recent) >= 3:  # 분기배당
            cands.append(_add_months(past[-1]["record"], 3))
        cands = sorted(c for c in cands if c >= today)
        if cands:
            nxt = {"record": cands[0], "per_share": past[-1]["per_share"], "pay": None,
                   "kind": past[-1]["kind"], "confirmed": False}
    if nxt:
        nxt["d_day"] = (nxt["record"] - today).days
        nxt["last_buy"], nxt["ex_date"] = _buy_dates(nxt["record"])

    def iso(r):
        return {k: (v.isoformat() if isinstance(v, date) else v) for k, v in r.items()}

    return {"next": iso(nxt) if nxt else None, "history": [iso(r) for r in reversed(past)][:8],
            "checked": datetime.now().strftime("%Y-%m-%d %H:%M")}


# ---------------------------------------------------------------- 보관 (메모리 + DB)

TTL = 6 * 3600
TABLE = "dividend_cache"
progress = {"done": 0, "total": 0, "running": False}


def _db_get(code):
    from sqlalchemy import text
    from .db import engine as db
    try:
        with db.connect() as c:
            row = c.execute(text(f"select checked, body from {TABLE} where code = :c"), {"c": code}).first()
    except Exception:
        return None
    return (row[0], json.loads(row[1])) if row else None


def _db_put(code, val):
    from sqlalchemy import text
    from .db import engine as db
    with db.begin() as c:
        c.execute(text(f"create table if not exists {TABLE} (code varchar(12) primary key, checked float, body text)"))
        c.execute(text(f"delete from {TABLE} where code = :c"), {"c": code})
        c.execute(text(f"insert into {TABLE} (code, checked, body) values (:c, :t, :b)"),
                  {"c": code, "t": time.time(), "b": json.dumps(val, ensure_ascii=False)})


def _refresh_dday(val):
    """저장해 둔 값의 D-day를 오늘 기준으로 다시 센다."""
    nd = val.get("next") if val else None
    if nd:
        rec = date.fromisoformat(nd["record"])
        nd["d_day"] = (rec - date.today()).days
        nd["last_buy"], nd["ex_date"] = (x.isoformat() for x in _buy_dates(rec))
    return val


def schedule(code, max_age=TTL):
    """메모리 → DB → 공시 순으로 찾는다. 실패하면 None."""
    hit = _cache.get(code) or _db_get(code)
    if hit and time.time() - hit[0] < max_age:
        _cache[code] = hit
        return _refresh_dday(hit[1])
    try:
        val = _load(code)
    except Exception:
        return _refresh_dday(hit[1]) if hit else None
    _cache[code] = (time.time(), val)
    try:
        _db_put(code, val)
    except Exception:
        pass
    return val


def cached(code):
    """네트워크 없이 보관된 값만 (목록 정렬용)."""
    hit = _cache.get(code)
    return _refresh_dday(hit[1]) if hit else None


def warm(codes, pause=0.3):
    """서버가 켜질 때 대상 종목의 배당 일정을 뒤에서 미리 채운다. DB에 12시간 안 값이 있으면 그것을 쓴다."""
    progress.update(done=0, total=len(codes), running=True)
    for code in codes:
        hit = _cache.get(code) or _db_get(code)
        if hit and time.time() - hit[0] < 2 * TTL:
            _cache[code] = hit
        else:
            schedule(code)
            time.sleep(pause)
        progress["done"] += 1
    progress["running"] = False
