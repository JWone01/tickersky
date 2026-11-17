"""코스피 업종(KRX 업종 지수)의 구성 종목과 실시간 등락.

- 구성 종목: pykrx get_index_portfolio_deposit_file(업종 지수, 날짜). KRX 계정이 있어야 받는다.
  한 번 받은 날짜는 DB(sector_members)에 저장하고, 계정이 없거나 실패하면 마지막 저장본을 쓴다.
  (구성 종목은 정기 변경 때만 바뀌어 며칠 지난 것도 거의 같다)
- 실시간 등락: 구성 종목의 지금 등락률을 시가총액으로 가중 평균한 값.
  실제 업종 지수(유동주식 비율 반영)와 조금 다를 수 있어 화면에는 '추정'으로 적는다.
"""
import threading
import time

import pandas as pd
from sqlalchemy import text

from . import krx
from .db import engine as db

TABLE = "sector_members"
state = {"date": None, "members": {}, "loading": False, "error": None}
_lock = threading.Lock()


def _from_db():
    try:
        df = pd.read_sql(text(f"select * from {TABLE} where date = (select max(date) from {TABLE})"), db)
    except Exception:
        return None, {}
    if df.empty:
        return None, {}
    return df["date"].iloc[0], {k: g["code"].tolist() for k, g in df.groupby("sector")}


def _from_krx(day):
    stock = krx._stock()
    ymd = day.replace("-", "")
    rows = []
    for t in stock.get_index_ticker_list(ymd, market="KOSPI"):
        name = stock.get_index_ticker_name(t)
        if any(w in name for w in krx._NOT_SECTOR) or name in krx._NOT_SECTOR_EXACT:
            continue
        try:
            codes = stock.get_index_portfolio_deposit_file(t, ymd) or []
        except Exception:
            codes = []
        time.sleep(krx.PAUSE)
        for c in codes:
            rows.append({"date": day, "sector": name, "code": c})
    if not rows:
        raise RuntimeError("업종 구성 종목을 받지 못했어요")
    df = pd.DataFrame(rows)
    with db.begin() as c:
        try:
            c.execute(text(f"delete from {TABLE} where date = :d"), {"d": day})
        except Exception:
            pass
        df.to_sql(TABLE, c, if_exists="append", index=False)
    return {k: g["code"].tolist() for k, g in df.groupby("sector")}


def load(day):
    """day(YYYY-MM-DD, 분석 자료 날짜) 기준 구성 종목을 채운다. 서버가 켜질 때 뒤에서 한 번 부른다."""
    with _lock:
        if state["loading"]:
            return
        state["loading"] = True
    try:
        d, m = _from_db()
        state.update(date=d, members=m)
        if d != day and krx.enabled():
            try:
                state.update(date=day, members=_from_krx(day), error=None)
            except Exception as e:
                state["error"] = str(e)
    finally:
        state["loading"] = False


def members(name):
    return state["members"].get(name, [])


def live_changes(listing):
    """업종별 지금 등락률 추정치(시가총액 가중). {업종: %}"""
    if not state["members"]:
        return {}
    lst = listing.set_index("code")
    out = {}
    for name, codes in state["members"].items():
        g = lst.reindex([c for c in codes if c in lst.index])
        g = g[g["marcap"] > 0]
        if len(g):
            out[name] = float((g["change_pct"] * g["marcap"]).sum() / g["marcap"].sum())
    return out
