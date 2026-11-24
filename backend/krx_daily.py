"""KRX 날짜별 전 종목 시세 모으기 (상장폐지 종목 포함 → 생존 편향 없음). KRX 계정 필요.

    .venv/bin/python -m backend.krx_daily backfill        # 2014년부터 빠진 날짜만 받기 (약 1시간)
    .venv/bin/python -m backend.krx_daily year 2020       # 한 해만 (backfill이 연도마다 새 프로세스로 부른다)

- 받은 원본은 따로 `data/krx_daily.db`에 쌓는다(수백 MB라 본 DB와 분리). 이미 받은 날짜는 건너뛴다.
- KRX 로그인은 1시간 뒤 만료되므로, 연도마다 새 프로세스를 띄워 다시 로그인한다.
- 지수 계산은 이 원본으로 만든 하루 요약(`breadth_daily`)만 쓴다: 오른·내린 종목 수와 거래대금, 52주 신고가·신저가 수.
"""
import subprocess
import sys
import time
from datetime import date

import numpy as np
import pandas as pd
from sqlalchemy import create_engine, text

from .db import ROOT

RAW = create_engine(f"sqlite:///{ROOT / 'data' / 'krx_daily.db'}", future=True)
PAUSE = 0.4
START_YEAR = 2014


def _done_dates():
    try:
        with RAW.connect() as c:
            return {r[0] for r in c.execute(text("select distinct date from raw"))}
    except Exception:
        return set()


def _trading_days(year):
    import FinanceDataReader as fdr
    end = min(date(year, 12, 31), date.today())
    k = fdr.DataReader("KS11", f"{year}-01-01", end.isoformat())
    return [d.strftime("%Y-%m-%d") for d in k.index]


def fetch_year(year):
    from .env import load_env
    load_env()
    from pykrx import stock
    done = _done_dates()
    days = [d for d in _trading_days(year) if d not in done]
    print(f"{year}: {len(days)}일 받기", flush=True)
    for i, d in enumerate(days):
        for attempt in range(3):
            try:
                df = stock.get_market_ohlcv(d.replace("-", ""), market="ALL")
                break
            except Exception as e:
                print(f"  {d} 실패({attempt + 1}): {str(e)[:60]}", flush=True)
                time.sleep(3)
        else:
            continue
        if df is None or df.empty or df["종가"].sum() == 0:
            continue
        out = pd.DataFrame({
            "date": d, "code": df.index, "high": df["고가"].values, "low": df["저가"].values,
            "close": df["종가"].values, "amount": df["거래대금"].values, "rate": df["등락률"].values,
        })
        with RAW.begin() as c:
            out.to_sql("raw", c, if_exists="append", index=False)
        if i % 50 == 0:
            print(f"  {d} ({i + 1}/{len(days)})", flush=True)
        time.sleep(PAUSE)


def backfill():
    for y in range(START_YEAR, date.today().year + 1):
        subprocess.run([sys.executable, "-m", "backend.krx_daily", "year", str(y)], check=False)
    with RAW.begin() as c:
        c.execute(text("create index if not exists ix_raw_date on raw(date)"))
    print("끝", flush=True)


def breadth_daily():
    """하루 요약: 오른·내린 종목 수와 거래대금, 52주(252거래일) 신고가·신저가 수. 거래가 없는 종목은 뺀다."""
    raw = pd.read_sql("select date, code, high, low, close, amount, rate from raw", RAW)
    raw = raw[raw["close"] > 0]
    hi = raw.pivot(index="date", columns="code", values="high").sort_index()
    lo = raw.pivot(index="date", columns="code", values="low").reindex(hi.index)
    prev_hi = hi.rolling(252, min_periods=200).max().shift(1)
    prev_lo = lo.where(lo > 0).rolling(252, min_periods=200).min().shift(1)
    new_hi = (hi > prev_hi).sum(axis=1)
    new_lo = (lo < prev_lo).sum(axis=1)
    listed = prev_hi.notna().sum(axis=1)
    g = raw.groupby("date")
    out = pd.DataFrame({
        "adv": g.apply(lambda x: (x["rate"] > 0).sum()),
        "dec": g.apply(lambda x: (x["rate"] < 0).sum()),
        "adv_amt": g.apply(lambda x: x.loc[x["rate"] > 0, "amount"].sum()),
        "dec_amt": g.apply(lambda x: x.loc[x["rate"] < 0, "amount"].sum()),
        "new_hi": new_hi, "new_lo": new_lo, "listed": listed,
    })
    out.index = pd.to_datetime(out.index)
    out.index.name = "date"
    return out.replace([np.inf, -np.inf], np.nan)


if __name__ == "__main__":
    cmd = sys.argv[1:] or ["backfill"]
    if cmd[0] == "year":
        fetch_year(int(cmd[1]))
    else:
        backfill()
