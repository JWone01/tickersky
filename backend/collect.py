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
    num = lambda col: pd.to_numeric(df[col], errors="coerce")  # 거래정지 종목은 '-'로 온다
    out = pd.DataFrame({
        "code": df["Code"],
        "name": df["Name"],
        "market": df["market"],
        "close": num("Close"),
        "change": num("Changes"),
        "change_pct": num("ChagesRatio"),
        "change_code": num("ChangeCode").fillna(3).astype(int),  # 1 상승 · 2 하락 · 3 보합
        "open": num("Open"),
        "high": num("High"),
        "low": num("Low"),
        "volume": num("Volume"),
        "amount": num("Amount"),
        "marcap": num("Marcap"),
    })
    return out[out["close"] > 0].reset_index(drop=True)


NAVER_LIST = "https://m.stock.naver.com/api/stocks/marketValue/{market}"


def _naver_page(market, page):
    import requests
    res = requests.get(NAVER_LIST.format(market=market), params={"page": page, "pageSize": 100},
                       headers={"User-Agent": "Mozilla/5.0 (K-Sentiment learning project)"}, timeout=6)
    res.raise_for_status()
    return res.json()


def fetch_listing_live():
    """장중 실시간 전 종목 시세 (네이버 금융, 비공식 경로). 시가·고가·저가는 없다.

    KRX 목록(fetch_listing)은 장중에도 전날 마감 값이거나, 거래정지 종목 때문에 실패할 때가 있어
    화면의 목록·오른/내린 종목 수·장중 분위기 점수에는 이 함수를 쓴다.
    """
    def num(v):
        v = (v or "").replace(",", "")
        try:
            return float(v)
        except ValueError:
            return float("nan")

    rows = []
    with ThreadPoolExecutor(8) as ex:
        for market in ("KOSPI", "KOSDAQ"):
            first = _naver_page(market, 1)
            pages = -(-first["totalCount"] // 100)
            for d in [first] + list(ex.map(lambda p: _naver_page(market, p), range(2, pages + 1))):
                for x in d["stocks"]:
                    if x.get("stockEndType") != "stock":
                        continue
                    code = x["compareToPreviousPrice"]["code"]  # 1 상한 2 상승 3 보합 4 하한 5 하락
                    rows.append({
                        "code": x["itemCode"], "name": x["stockName"], "market": market,
                        "close": num(x["closePrice"]), "change": num(x["compareToPreviousClosePrice"]),
                        "change_pct": num(x["fluctuationsRatio"]),
                        "change_code": 1 if code in ("1", "2") else 2 if code in ("4", "5") else 3,
                        "open": float("nan"), "high": float("nan"), "low": float("nan"),
                        "volume": num(x["accumulatedTradingVolume"]),
                        "amount": num(x["accumulatedTradingValue"]) * 1e6,  # 백만원
                        "marcap": num(x["marketValue"]) * 1e8,  # 억원
                        "traded_at": x.get("localTradedAt"),
                    })
    df = pd.DataFrame(rows).drop_duplicates("code")
    df = df[df["code"].str.endswith("0") & ~df["name"].str.contains("스팩") & (df["close"] > 0)]
    return df.reset_index(drop=True)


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
