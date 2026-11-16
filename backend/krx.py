"""pykrx 보강 데이터 (선택). KRX_ID·KRX_PW 환경변수가 있을 때만 동작한다.

- 투자자별 순매수(외국인·기관·개인): 경영진 브리핑의 수급 카드
- PER·PBR·배당수익률: 추천 종목의 밸류에이션 확인

로그인 정보가 없거나 KRX 응답이 비면 None을 돌려주고, 나머지 계산은 그대로 진행된다.
"""
import os
from datetime import date, timedelta

import pandas as pd


def enabled():
    return bool(os.environ.get("KRX_ID") and os.environ.get("KRX_PW"))


def investor_flows(days=60):
    """코스피·코스닥 투자자별 일별 순매수 금액(원)."""
    if not enabled():
        return None
    from pykrx import stock
    end = date.today()
    start = end - timedelta(days=days * 2)
    frames = []
    for market in ("KOSPI", "KOSDAQ"):
        try:
            df = stock.get_market_trading_value_by_date(
                start.strftime("%Y%m%d"), end.strftime("%Y%m%d"), market)
        except Exception:
            return None
        if df.empty:
            return None
        df = df.rename(columns={"기관합계": "inst", "개인": "indiv", "외국인합계": "foreign"})
        df = df[["inst", "indiv", "foreign"]].tail(days)
        df["market"] = market
        df.index.name = "date"
        frames.append(df.reset_index())
    return pd.concat(frames, ignore_index=True)


def fundamentals(asof):
    """asof 날짜(YYYY-MM-DD)의 전 종목 PER·PBR·배당수익률."""
    if not enabled():
        return None
    from pykrx import stock
    day = asof.replace("-", "")
    frames = []
    for market in ("KOSPI", "KOSDAQ"):
        try:
            df = stock.get_market_fundamental(day, market=market)
        except Exception:
            return None
        if df.empty:
            return None
        frames.append(df[["PER", "PBR", "DIV"]])
    df = pd.concat(frames)
    df.columns = ["per", "pbr", "div"]
    df.index.name = "code"
    return df.reset_index()
