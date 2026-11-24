"""환율: 달러·엔·유로·위안 대비 원화, 달러인덱스. 외국인 투자자 동향을 볼 때 함께 보는 참고 지표.

- 출처: FinanceDataReader(Yahoo Finance). 몇 분 늦을 수 있다.
- 위안/원은 Yahoo에 과거 값이 없어서 (달러/원 ÷ 달러/위안)으로 계산한다.
- 엔은 100엔 기준으로 보여준다.
"""
import threading
import time

import FinanceDataReader as fdr
import pandas as pd

PAIRS = [  # (키, 화면 이름, 단위)
    ("USD", "미국 달러", "1달러"),
    ("JPY", "일본 엔", "100엔"),
    ("EUR", "유로", "1유로"),
    ("CNY", "중국 위안", "1위안"),
]
_cache = {"at": 0.0, "hist": None}
_lock = threading.Lock()


def history(start="2014-01-01"):
    """날짜별 원화 환율과 달러인덱스(DXY). 10분 보관."""
    with _lock:
        if _cache["hist"] is not None and time.time() - _cache["at"] < 600 and start == "2014-01-01":
            return _cache["hist"]
        get = lambda s: fdr.DataReader(s, start)["Close"]  # noqa: E731
        usd = get("USD/KRW")
        df = pd.DataFrame({
            "USD": usd,
            "JPY": get("JPY/KRW") * 100,
            "EUR": get("EUR/KRW"),
            "CNY": usd / get("USD/CNY"),
            "DXY": get("DX-Y.NYB"),
        }).sort_index().ffill().dropna()
        df.index = pd.to_datetime(df.index).tz_localize(None).normalize()
        df = df[~df.index.duplicated(keep="last")]
        if start == "2014-01-01":
            _cache.update(at=time.time(), hist=df)
        return df


def snapshot(foreign_today=None):
    """화면용: 지금 값, 전날 대비, 한 달 변화, 최근 60일 추이, 쉬운 설명 한 줄."""
    h = history()
    last = h.iloc[-1]
    prev = h.iloc[-2]
    month = h.iloc[-22] if len(h) > 22 else h.iloc[0]
    items = []
    for key, name, unit in PAIRS:
        items.append({
            "key": key, "name": name, "unit": unit, "price": round(float(last[key]), 2),
            "change": round(float(last[key] - prev[key]), 2),
            "change_pct": round(float(last[key] / prev[key] - 1) * 100, 2),
            "month_pct": round(float(last[key] / month[key] - 1) * 100, 2),
            "series": [round(float(v), 2) for v in h[key].iloc[-60:]],
        })
    usd_m = items[0]["month_pct"]
    if usd_m >= 2:
        note = f"한 달 새 달러가 {usd_m:.1f}% 비싸졌어요(원화 약세). 외국인 투자자에게 환율 손해가 생겨 한국 주식을 팔려는 쪽으로 기울 수 있어요."
    elif usd_m <= -2:
        note = f"한 달 새 달러가 {abs(usd_m):.1f}% 싸졌어요(원화 강세). 외국인 투자자에게 환율 이익이 생겨 한국 주식을 사려는 쪽으로 기울 수 있어요."
    else:
        note = "한 달 동안 달러 환율이 크게 움직이지 않았어요."
    return {
        "date": h.index[-1].strftime("%Y-%m-%d"), "items": items,
        "dxy": {"price": round(float(last["DXY"]), 2), "change_pct": round(float(last["DXY"] / prev["DXY"] - 1) * 100, 2)},
        "foreign_today": foreign_today, "note": note,
        "source": "Yahoo Finance (FinanceDataReader), 몇 분 늦을 수 있음",
    }


# ---------------------------------------------------------------- 환율 상세 (종목 화면처럼)
# 실시간: 네이버 금융의 하나은행 고시 환율(하루 수백 회차, 약 1분 간격). 비공식 경로라 막히면 Yahoo 일별 값만 보인다.
# 일·주·월봉: 위 history()(Yahoo, 종가)로 만든다. 종가만 있어서 봉의 시가는 전날 종가로 둔다.
import requests  # noqa: E402

NAVER_CODE = {"USD": "FX_USDKRW", "JPY": "FX_JPYKRW", "EUR": "FX_EURKRW", "CNY": "FX_CNYKRW"}
UA = {"User-Agent": "Mozilla/5.0 (TickerSky learning project)"}
_live, _intra = {}, {}


def _f(x):
    try:
        return float(str(x).replace(",", ""))
    except (TypeError, ValueError):
        return None


def live(key):
    """지금 고시 환율. 10초 보관."""
    hit = _live.get(key)
    if hit and time.time() - hit[0] < 10:
        return hit[1]
    d = requests.get(f"https://api.stock.naver.com/marketindex/exchange/{NAVER_CODE[key]}", headers=UA, timeout=6).json()["exchangeInfo"]
    name, unit = next((n, u) for k, n, u in PAIRS if k == key)
    out = {"key": key, "name": name, "unit": unit, "price": _f(d.get("closePrice")), "change": _f(d.get("fluctuations")),
           "change_pct": _f(d.get("fluctuationsRatio")), "time": (d.get("localTradedAt") or "")[:16].replace("T", " "),
           "round": d.get("degreeCount"), "open": d.get("marketStatus") == "OPEN", "source": "하나은행 고시 (네이버 금융)"}
    if out["change_pct"] is not None and out["change"] is not None and out["price"]:
        # 네이버는 등락 부호를 따로 주므로, 전날 값과 비교해 부호를 맞춘다
        prev = _intraday_raw(key)[1]
        if prev and out["price"] < prev:
            out["change"], out["change_pct"] = -abs(out["change"]), -abs(out["change_pct"])
    _live[key] = (time.time(), out)
    return out


def _intraday_raw(key):
    """(오늘 고시 [(시각 'YYYY-MM-DD HH:MM', 값)], 전날 마지막 값). 30초 보관."""
    hit = _intra.get(key)
    if hit and time.time() - hit[0] < 30:
        return hit[1]
    r = requests.get("https://m.stock.naver.com/front-api/chart/pricesByPeriod", headers=UA, timeout=8,
                     params={"reutersCode": NAVER_CODE[key], "category": "exchange", "chartInfoType": "marketindex",
                             "scriptChartType": "day"}).json()["result"]
    pts = [(f"{p['localDateTime'][:4]}-{p['localDateTime'][4:6]}-{p['localDateTime'][6:8]} {p['localDateTime'][8:10]}:{p['localDateTime'][10:12]}",
            float(p["currentPrice"])) for p in r.get("priceInfos", [])]
    val = (pts, _f(r.get("lastClosePrice")))
    _intra[key] = (time.time(), val)
    return val


def intraday(key, k=1):
    """오늘 고시 환율을 k분 봉으로. v(거래량)는 고시 횟수."""
    pts, prev = _intraday_raw(key)
    bars = []
    for t, v in pts:
        mins = int(t[11:13]) * 60 + int(t[14:16])
        slot = mins // k * k
        tt = f"{t[:10]} {slot // 60:02d}:{slot % 60:02d}"
        if bars and bars[-1]["t"] == tt:
            b = bars[-1]
            b["h"], b["l"], b["c"], b["v"] = max(b["h"], v), min(b["l"], v), v, b["v"] + 1
        else:
            bars.append({"t": tt, "o": v, "h": v, "l": v, "c": v, "v": 1})
    return {"bars": bars, "prev_close": prev}


def daily(key, years=10):
    """일봉(종가 기준). 시가 = 전날 종가."""
    h = history()[key]
    h = h[h.index >= h.index[-1] - pd.Timedelta(days=365 * years)]
    prev = h.shift(1).bfill()
    return [{"t": d.strftime("%Y-%m-%d"), "o": round(float(o), 2), "h": round(float(max(o, c)), 2),
             "l": round(float(min(o, c)), 2), "c": round(float(c), 2), "v": 0} for d, o, c in zip(h.index, prev, h)]
