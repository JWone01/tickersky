"""채권 금리 (KRX 장외 채권 수익률). KRX 계정 필요. 새 지수의 '신용 금리차'와 '안전자산 수요'에 쓴다.

    .venv/bin/python -m backend.macro      # 2014년부터 받아 data/ksentiment.db의 bond_daily에 저장 (1~2분)
"""
import time
from datetime import date

import pandas as pd

from .db import engine as db
from .env import load_env

SERIES = {"ktb3": "국고채3년", "ktb10": "국고채10년", "aa3": "회사채AA", "bbb3": "회사채BBB"}  # pykrx 이름 (AA-·BBB- 무보증 3년)


def fetch(start_year=2014):
    load_env()
    from pykrx import bond
    cols = {}
    for key, name in SERIES.items():
        parts = []
        for y in range(start_year, date.today().year + 1):
            end = min(date(y, 12, 31), date.today())
            for attempt in range(3):
                try:
                    d = bond.get_otc_treasury_yields(f"{y}0101", end.strftime("%Y%m%d"), name)
                    break
                except Exception as e:
                    print(f"  {name} {y} 실패({attempt + 1}): {str(e)[:60]}")
                    time.sleep(3)
            else:
                continue
            if d is not None and len(d):
                parts.append(d["수익률"])
            time.sleep(0.6)
        s = pd.concat(parts) if parts else pd.Series(dtype=float)
        s.index = pd.to_datetime(s.index)
        cols[key] = s[~s.index.duplicated()]
        print(f"{name}: {len(cols[key])}일")
    df = pd.DataFrame(cols).sort_index()
    df.index.name = "date"
    return df


def foreign_flows(start_year=2014):
    """코스피+코스닥 외국인 일별 순매수 금액(원). 환율과 외국인 수급의 관계를 확인하는 데 쓴다."""
    load_env()
    from pykrx import stock
    parts = []
    for market in ("KOSPI", "KOSDAQ"):
        for y in range(start_year, date.today().year + 1):
            end = min(date(y, 12, 31), date.today())
            try:
                d = stock.get_market_trading_value_by_date(f"{y}0101", end.strftime("%Y%m%d"), market)
                parts.append(d[["외국인합계"]].rename(columns={"외국인합계": market}))
            except Exception as e:
                print(f"  외국인 {market} {y} 실패: {str(e)[:60]}")
            time.sleep(0.6)
    df = pd.concat(parts).groupby(level=0).sum(min_count=1)
    df.index = pd.to_datetime(df.index)
    df["foreign"] = df.sum(axis=1)
    df.index.name = "date"
    print(f"외국인 순매수: {len(df)}일")
    return df[["foreign"]]


if __name__ == "__main__":
    df = fetch()
    with db.begin() as c:
        df.reset_index().to_sql("bond_daily", c, if_exists="replace", index=False)
    print(df.tail(3))
    ff = foreign_flows()
    with db.begin() as c:
        ff.reset_index().to_sql("foreign_daily", c, if_exists="replace", index=False)
