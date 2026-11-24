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
