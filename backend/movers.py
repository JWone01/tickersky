"""날짜별 오른·보합·내린 종목.

- 오늘(가장 최근 거래일, 장중 포함): KRX 전 종목 실시간 목록 (FinanceDataReader, 60초 캐시)
- 지난 날짜: pykrx get_market_ohlcv(날짜, 코스피/코스닥) — KRX 계정 필요. 한 번 받은 날짜는 DB(movers_daily)에 저장
- 오늘 목록과 같게 우선주(코드가 0으로 끝나지 않음)와 스팩은 뺀다.
"""
import pandas as pd
from sqlalchemy import text

from . import krx
from .db import engine as db

TABLE = "movers_daily"


def _from_db(day):
    try:
        return pd.read_sql(text(f"select * from {TABLE} where date = :d"), db, params={"d": day})
    except Exception:
        return pd.DataFrame()


def _from_krx(day):
    if not krx.enabled():
        raise RuntimeError("지난 날짜는 KRX 계정(.env의 KRX_ID, KRX_PW)이 있어야 볼 수 있어요")
    from pykrx import stock
    frames = []
    for mk in ("KOSPI", "KOSDAQ"):
        df = stock.get_market_ohlcv(day.replace("-", ""), market=mk)
        if df is None or df.empty:
            continue
        df = df.reset_index().rename(columns={"티커": "code", "종가": "close", "등락률": "change_pct",
                                              "거래대금": "amount", "거래량": "volume"})
        df["market"] = mk
        frames.append(df[["code", "market", "close", "change_pct", "amount", "volume"]])
    if not frames:
        raise RuntimeError("그날 시세가 없어요 (휴장일일 수 있어요)")
    out = pd.concat(frames, ignore_index=True)
    out = out[out["close"] > 0]
    out["date"] = day
    with db.begin() as c:
        out.to_sql(TABLE, c, if_exists="append", index=False)
    return out


def for_day(day, listing, live_day):
    """day(YYYY-MM-DD)의 전 종목 등락. listing은 이름을 붙이고 오늘 값을 쓰는 데 쓴다."""
    names = dict(zip(listing["code"], listing["name"]))
    if day == live_day:
        df = listing[["code", "name", "market", "close", "change_pct", "amount", "volume"]].copy()
        df["change_code"] = listing["change_code"]
    else:
        df = _from_db(day)
        if df.empty:
            df = _from_krx(day)
        df = df.copy()
        df["name"] = df["code"].map(names)
        # 상장폐지 등으로 지금 목록에 없는 종목은 코드로 보여준다
        df["name"] = df["name"].fillna(df["code"])
        df["change_code"] = df["change_pct"].map(lambda v: 1 if v > 0 else 2 if v < 0 else 3)
    df = df[df["code"].str.endswith("0") & ~df["name"].str.contains("스팩")]
    return df
