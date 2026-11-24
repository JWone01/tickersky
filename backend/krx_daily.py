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


SUMMARY = "breadth"  # krx_daily.db 안의 하루 요약 표 (작음). 원본 raw는 연도 단위로만 읽는다


def _summarize_year(year):
    """year 한 해의 하루 요약. 52주 신고가·신저가를 세려고 그 전 약 1년치도 같이 읽는다(전체를 한 번에 읽지 않음)."""
    a, b = f"{year - 1}-01-01", f"{year}-12-31"
    raw = pd.read_sql(text("select date, code, high, low, close, amount, rate from raw where date >= :a and date <= :b"),
                      RAW, params={"a": a, "b": b})
    raw = raw[raw["close"] > 0]
    if raw.empty:
        return pd.DataFrame()
    hi = raw.pivot(index="date", columns="code", values="high").sort_index()
    lo = raw.pivot(index="date", columns="code", values="low").reindex(hi.index)
    prev_hi = hi.rolling(252, min_periods=200).max().shift(1)
    prev_lo = lo.where(lo > 0).rolling(252, min_periods=200).min().shift(1)
    up, down = raw["rate"] > 0, raw["rate"] < 0
    g = raw.assign(adv=up, dec=down, adv_amt=raw["amount"].where(up, 0), dec_amt=raw["amount"].where(down, 0)) \
        .groupby("date")[["adv", "dec", "adv_amt", "dec_amt"]].sum()
    out = g.assign(new_hi=(hi > prev_hi).sum(axis=1), new_lo=(lo < prev_lo).sum(axis=1),
                   listed=prev_hi.notna().sum(axis=1))
    # 첫해(2014)는 앞 1년이 없어 신고가·신저가가 비는 것이 맞다 (전에도 같았음)
    return out[out.index >= f"{year}-01-01"].replace([np.inf, -np.inf], np.nan).reset_index()


def build_summary(years=None, log=print):
    """연도별 요약을 채운다. 이미 끝난 해(요약 날짜 수 = 원본 날짜 수)는 건너뛰므로 두 번째부터는 거의 바로 끝난다."""
    with RAW.connect() as c:
        raw_n = dict(c.execute(text("select substr(date, 1, 4), count(distinct date) from raw group by 1")).all())
        try:
            sum_n = dict(c.execute(text(f"select substr(date, 1, 4), count(*) from {SUMMARY} group by 1")).all())
        except Exception:
            sum_n = {}
    for y in sorted(int(k) for k in raw_n):
        if years and y not in years:
            continue
        if sum_n.get(str(y)) == raw_n[str(y)]:
            continue
        t = time.time()
        df = _summarize_year(y)
        with RAW.begin() as c:
            try:
                c.execute(text(f"delete from {SUMMARY} where date >= :a and date <= :b"), {"a": f"{y}-01-01", "b": f"{y}-12-31"})
            except Exception:
                pass  # 표가 아직 없음
            df.to_sql(SUMMARY, c, if_exists="append", index=False)
        log(f"  요약 {y}: {len(df)}일, {time.time() - t:.1f}초")


def breadth_daily(build=True):
    """하루 요약: 오른·내린 종목 수와 거래대금, 52주(252거래일) 신고가·신저가 수. 거래가 없는 종목은 뺀다."""
    if build:
        build_summary()
    out = pd.read_sql(text(f"select * from {SUMMARY} order by date"), RAW)
    out["date"] = pd.to_datetime(out["date"])
    return out.set_index("date")


if __name__ == "__main__":
    cmd = sys.argv[1:] or ["backfill"]
    if cmd[0] == "year":
        fetch_year(int(cmd[1]))
    else:
        backfill()
