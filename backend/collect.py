"""시장 데이터 수집 (FinanceDataReader).

- 코스피·코스닥 지수 일봉 (종가, 거래대금)
- KRX 전 종목 현재 시세 목록
- 분석 대상 종목(시가총액 상위)의 일봉
"""
from concurrent.futures import ThreadPoolExecutor

import FinanceDataReader as fdr
import pandas as pd

START = "2013-01-01"
UNIVERSE_SIZE = {"KOSPI": 120, "KOSDAQ": 60}


def fetch_indices(start=START):
    ks = fdr.DataReader("KS11", start)
    kq = fdr.DataReader("KQ11", start)
    df = pd.DataFrame({
        "kospi_close": ks["Close"],
        "kospi_amount": ks["Amount"],
        "kosdaq_close": kq["Close"],
        "kosdaq_amount": kq["Amount"],
    }).dropna()
    df.index.name = "date"
    return df


def fetch_listing():
    """KRX 전 종목 현재 시세. 우선주·스팩·코넥스는 제외한다."""
    raw = fdr.StockListing("KRX")
    df = raw[raw["Market"].isin(["KOSPI", "KOSDAQ", "KOSDAQ GLOBAL"])].copy()
    df["market"] = df["Market"].replace({"KOSDAQ GLOBAL": "KOSDAQ"})
    df = df[df["Code"].str.endswith("0") & ~df["Name"].str.contains("스팩")]
    return pd.DataFrame({
        "code": df["Code"],
        "name": df["Name"],
        "market": df["market"],
        "close": df["Close"].astype(float),
        "change": df["Changes"].astype(float),
        "change_pct": df["ChagesRatio"].astype(float),
        "change_code": df["ChangeCode"].astype(int),  # 1 상승 · 2 하락 · 3 보합
        "open": df["Open"].astype(float),
        "high": df["High"].astype(float),
        "low": df["Low"].astype(float),
        "volume": df["Volume"].astype(float),
        "amount": df["Amount"].astype(float),
        "marcap": df["Marcap"].astype(float),
    }).reset_index(drop=True)


def universe_from(listing):
    parts = [
        listing[listing["market"] == m].nlargest(n, "marcap")
        for m, n in UNIVERSE_SIZE.items()
    ]
    return pd.concat(parts).reset_index(drop=True)


def _one(code, start):
    try:
        df = fdr.DataReader(code, start)
    except Exception:
        return None
    if df.empty:
        return None
    df = df[["Open", "High", "Low", "Close", "Volume"]].copy()
    df.columns = ["open", "high", "low", "close", "volume"]
    df["code"] = code
    df.index.name = "date"
    return df.reset_index()


def fetch_prices(codes, start=START, workers=8):
    with ThreadPoolExecutor(workers) as ex:
        frames = [f for f in ex.map(lambda c: _one(c, start), codes) if f is not None]
    prices = pd.concat(frames, ignore_index=True)
    # 거래정지일 등 0원 행은 계산을 깨뜨리므로 버린다.
    return prices[prices["close"] > 0]
