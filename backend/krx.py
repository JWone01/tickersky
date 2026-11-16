"""pykrx 보강 데이터 (선택). KRX_ID·KRX_PW 환경변수가 있을 때만 동작한다.

- 투자자별 순매수(외국인·기관·개인)          → '누가 사고 팔았나'
- 코스피 PER·PBR·배당수익률 일별 추이        → '지금 시장이 비싼가 싼가'
- 코스피 업종 지수 등락률(오늘·1주)          → '어떤 업종이 올랐나'
- 코스피·코스닥 공매도 거래대금 일별 추이     → '공매도 동향'
- 전 종목 PER·PBR·배당수익률                 → 종목 상세 참고 정보

모두 점수 계산에는 쓰지 않는 참고 정보다. 로그인 정보가 없거나 KRX 응답이 비면
None을 돌려주고, 나머지 계산은 그대로 진행된다.

주의: pykrx는 import 시점에 KRX_ID·KRX_PW를 읽어 로그인한다.
반드시 load_env() 이후에 이 모듈의 함수를 호출해야 한다(pykrx는 함수 안에서 늦게 import).
"""
import os
import time
from datetime import date, timedelta

import pandas as pd

PAUSE = 1.0  # KRX 서버 차단을 피하기 위한 요청 간격(초). pykrx 문서 권장값.
KOSPI_INDEX = "1001"

# 업종 지수가 아닌 묶음·전략 지수를 거르는 단어
_NOT_SECTOR = ("코스피", "KRX", "KOSPI", "200", "100", "50", "대형", "중형", "소형", "배당", "ESG",
               "레버리지", "인버스", "선물", "커버드", "TR", "동일가중", "밸류", "성장", "우선주")
_NOT_SECTOR_EXACT = {"제조"}


def enabled():
    return bool(os.environ.get("KRX_ID") and os.environ.get("KRX_PW"))


def _stock():
    from pykrx import stock
    return stock


def _ymd(d):
    return d.strftime("%Y%m%d")


def _yearly(start, end):
    """[start, end]를 1년 단위 구간으로 자른다. 긴 기간 한 번에 요청하면 KRX가 거부할 수 있다."""
    cur = start
    while cur <= end:
        nxt = min(date(cur.year, 12, 31), end)
        yield cur, nxt
        cur = nxt + timedelta(days=1)


def _safe(fn, *args, **kwargs):
    try:
        df = fn(*args, **kwargs)
    except Exception as e:  # 네트워크, 로그인 만료, 열 이름 변경 등
        print(f"  pykrx {fn.__name__} 실패: {type(e).__name__}: {e}")
        return None
    finally:
        time.sleep(PAUSE)
    if df is None or df.empty:
        return None
    return df


# ---------------------------------------------------------------- 수급

def investor_flows(days=60):
    """코스피·코스닥 투자자별 일별 순매수 금액(원). 열: date, market, inst, indiv, foreign"""
    if not enabled():
        return None
    stock = _stock()
    end = date.today()
    start = end - timedelta(days=days * 2)
    frames = []
    for market in ("KOSPI", "KOSDAQ"):
        df = _safe(stock.get_market_trading_value_by_date, _ymd(start), _ymd(end), market)
        if df is None:
            return None
        df = df.rename(columns={"기관합계": "inst", "개인": "indiv", "외국인합계": "foreign"})
        df = df[["inst", "indiv", "foreign"]].tail(days)
        df["market"] = market
        df.index.name = "date"
        frames.append(df.reset_index())
    return pd.concat(frames, ignore_index=True)


# ---------------------------------------------------------------- 밸류에이션

def index_valuation(start=date(2015, 1, 1)):
    """코스피 지수 PER·PBR·배당수익률 일별. 열: date, per, pbr, div"""
    if not enabled():
        return None
    stock = _stock()
    frames = []
    for a, b in _yearly(start, date.today()):
        df = _safe(stock.get_index_fundamental, _ymd(a), _ymd(b), KOSPI_INDEX)
        if df is not None:
            frames.append(df)
    if not frames:
        return None
    df = pd.concat(frames)
    df = df.rename(columns={"PER": "per", "PBR": "pbr", "배당수익률": "div"})[["per", "pbr", "div"]]
    df = df[(df["per"] > 0) & (df["pbr"] > 0)]  # 휴일·결측은 0으로 오는 경우가 있다
    df.index = pd.to_datetime(df.index)
    df.index.name = "date"
    return df[~df.index.duplicated()].reset_index()


# ---------------------------------------------------------------- 업종

def sector_changes(asof):
    """asof(YYYY-MM-DD) 기준 코스피 업종 지수의 하루·1주 등락률(%). 열: name, chg_1d, chg_1w"""
    if not enabled():
        return None
    stock = _stock()
    day = pd.Timestamp(asof).date()
    week_ago = day - timedelta(days=7)
    one = _safe(stock.get_index_price_change, _ymd(day), _ymd(day), "KOSPI")
    wk = _safe(stock.get_index_price_change, _ymd(week_ago), _ymd(day), "KOSPI")
    if one is None:
        return None
    out = pd.DataFrame({"chg_1d": one["등락률"]})
    if wk is not None:
        out["chg_1w"] = wk["등락률"].reindex(out.index)
    else:
        out["chg_1w"] = None
    out.index.name = "name"
    out = out.reset_index()
    out = out[~out["name"].astype(str).str.contains("|".join(_NOT_SECTOR)) & ~out["name"].isin(_NOT_SECTOR_EXACT)]
    return out.reset_index(drop=True) if len(out) else None


# ---------------------------------------------------------------- 공매도

def shorting(start=date(2019, 1, 1)):
    """코스피·코스닥 공매도 거래대금(원) 일별. KRX는 T+2일 이후 공개한다. 열: date, market, short_value"""
    if not enabled():
        return None
    stock = _stock()
    frames = []
    for market in ("KOSPI", "KOSDAQ"):
        for a, b in _yearly(start, date.today()):
            df = _safe(stock.get_shorting_investor_value_by_date, _ymd(a), _ymd(b), market)
            if df is None:
                continue
            df = df[["합계"]].rename(columns={"합계": "short_value"})
            df.index = pd.to_datetime(df.index)
            df.index.name = "date"
            df["market"] = market
            frames.append(df.reset_index())
    if not frames:
        return None
    return pd.concat(frames, ignore_index=True)


# ---------------------------------------------------------------- 종목 지표 (투자매력도용)

def stock_fundamentals(day, day_1y):
    """전 종목 재무 지표. day·day_1y는 거래일(YYYY-MM-DD). 열: code, per, pbr, div, eps, bps, eps_1y"""
    if not enabled():
        return None
    stock = _stock()
    now = _safe(stock.get_market_fundamental, day.replace("-", ""), market="ALL")
    if now is None:
        return None
    ago = _safe(stock.get_market_fundamental, day_1y.replace("-", ""), market="ALL")
    df = now[["PER", "PBR", "DIV", "EPS", "BPS"]].copy()
    df.columns = ["per", "pbr", "div", "eps", "bps"]
    df["eps_1y"] = ago["EPS"].reindex(df.index) if ago is not None else None
    df.index.name = "code"
    return df.reset_index()


def stock_flows(start, last):
    """종목별 외국인·기관 순매수 금액(원). start~last는 최근 약 20거래일, last는 마지막 거래일.
    열: code, foreign_20d, inst_20d, foreign_1d, inst_1d"""
    if not enabled():
        return None
    stock = _stock()
    a, b = start.replace("-", ""), last.replace("-", "")
    cols = {}
    for key, investor in (("foreign", "외국인"), ("inst", "기관합계")):
        for span, frm in (("20d", a), ("1d", b)):
            parts = []
            for market in ("KOSPI", "KOSDAQ"):
                df = _safe(stock.get_market_net_purchases_of_equities, frm, b, market, investor)
                if df is not None:
                    parts.append(df["순매수거래대금"])
            if parts:
                cols[f"{key}_{span}"] = pd.concat(parts)
    if not cols:
        return None
    df = pd.DataFrame(cols)
    df.index.name = "code"
    return df.reset_index()
