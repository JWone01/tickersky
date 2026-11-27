"""API가 함께 쓰는 상태: DB에서 읽은 지수·종목 자료(S), 전 종목 실시간 목록, 장중 분위기 점수, 반올림 도우미."""
import json
import threading
import time

import numpy as np
import pandas as pd

from . import board, collect, engine as E, fx, realtime
from .db import engine as db

SIGNAL_KEYS = [s[0] for s in E.SIGNALS]  # 기존 지수. 새 지수를 쓰게 되면 S.load가 S.keys를 바꾼다


class State:
    lock = threading.Lock()
    refreshing = False

    def load(self):
        # 검증(validate_index)에서 새 지수가 미리 정한 기준을 통과했으면 새 지수를 홈의 점수로 쓴다
        self.validation, self.version, self.signals_def = None, "v1", E.SIGNALS
        try:
            self.validation = json.loads(pd.read_sql("select json from index_validation", db)["json"].iloc[0])
            if self.validation.get("adopt_v2"):
                self.version, self.signals_def = "v2", E.SIGNALS_V2
        except Exception:
            pass
        self.keys = [s[0] for s in self.signals_def]
        sfx = "_v2" if self.version == "v2" else ""
        idx = pd.read_sql(f"select * from index_daily{sfx}", db, parse_dates=["date"]).set_index("date")
        market = pd.read_sql("select * from market_daily", db, parse_dates=["date"]).set_index("date")
        comp = pd.read_sql(f"select * from index_components{sfx}", db, parse_dates=["date"])
        score = comp.pivot(index="date", columns="signal", values="score")[self.keys]
        raw = comp.pivot(index="date", columns="signal", values="raw")[self.keys]
        if self.version == "v2":
            self.breadth = pd.read_sql("select * from breadth_daily", db, parse_dates=["date"]).set_index("date")
            self.bonds = pd.read_sql("select * from bond_daily", db, parse_dates=["date"]).set_index("date")
        sig = pd.read_sql("select * from stock_signals", db)
        # 설명 문장은 저장된 숫자로 다시 만든다 (문구를 고치면 파이프라인을 다시 돌리지 않아도 바로 반영)
        try:
            sig["reasons"] = sig.apply(lambda x: E._signal(x)[1], axis=1)
        except Exception:
            sig["reasons"] = sig["reasons"].map(json.loads)
        prices = pd.read_sql("select code, date, open, high, low, close, volume from stock_prices",
                             db, parse_dates=["date"])
        def optional(table, **kw):
            try:
                return pd.read_sql(f"select * from {table}", db, **kw)
            except Exception:  # KRX 보강 데이터를 아직 받지 않았으면 테이블이 없다
                return None

        flows = optional("investor_flows", parse_dates=["date"])
        self.valuation = optional("market_valuation", parse_dates=["date"])
        self.fund_all = optional("fundamentals_all")
        self.sectors = optional("sector_changes")
        self.shorting = optional("shorting_daily", parse_dates=["date"])
        self.score_hist = optional("stock_score_history")
        stocks = pd.read_sql("select * from stocks", db)

        kospi = market["kospi_close"]
        self.idx, self.market, self.score, self.raw = idx, market, score, raw
        self.signals = sig.set_index("code")
        self.ohlc = {c: g.drop(columns="code").sort_values("date") for c, g in prices.groupby("code")}
        self.spark = {c: g["close"].iloc[-20:].round(0).tolist() for c, g in self.ohlc.items()}
        self.bt = E.backtest(idx, kospi)
        self.analogs = E.analogs(score, kospi)
        self.flows = flows
        self.listing_db = stocks
        self.listing, self.listing_at = stocks, 0.0
        board._names.update(zip(stocks["code"], stocks["name"]))  # 게시판 글의 종목 이름
        self.listing_src = "saved"  # live · krx · saved
        self.listing_time = self.idx.index[-1].strftime("%Y-%m-%d") + " 마감"


S = State()
S.load()  # 경로 모듈과 뒤에서 도는 작업들이 읽기 전에 채운다


def live_listing():
    """전 종목 시세. 60초 캐시.

    네이버 실시간 목록 → (실패 시) KRX 목록 → (실패 시) 마지막 저장본 순으로 쓴다.
    S.listing_src에 지금 쓰는 출처와 기준 시각을 남겨 화면에 보여준다.
    """
    if time.time() - S.listing_at > 60:
        for src, fn in (("live", collect.fetch_listing_live), ("krx", collect.fetch_listing)):
            try:
                fresh = fn()
                if len(fresh) < 1000:
                    raise ValueError("목록이 너무 짧음")
                fresh["in_universe"] = fresh["code"].isin(S.signals.index).astype(int)
                # 실시간 목록에 없는 시가·고가·저가는 저장본으로 채우지 않는다(날짜가 다르므로)
                S.listing, S.listing_src = fresh, src
                ts = fresh["traded_at"].dropna().max() if "traded_at" in fresh else None
                S.listing_time = (ts[:16].replace("T", " ") if isinstance(ts, str) else time.strftime("%Y-%m-%d %H:%M"))
                break
            except Exception:
                continue
        S.listing_at = time.time()
    return S.listing


def r(x, n=2):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)


# ---------------------------------------------------------------- 실시간

_live = {"at": 0.0, "data": None}


def _live_market():
    """장중 잠정 분위기 점수. 마지막 저장일까지의 데이터에 오늘의 실시간 값을 한 줄 붙여 같은 규칙으로 다시 계산한다.

    - 코스피·코스닥 지수: 실시간 (네이버)
    - 오른·내린 종목 수: KRX 전 종목 시세 중 분석 대상 종목 (60초 캐시)
    - 거래대금: 장중에는 하루치가 다 쌓이지 않아 '거래 활발함'이 낮게 나오므로, 장 마감 전까지는 전날 값을 쓴다.
    """
    q = realtime.index_quotes()
    ks, kq = q["KOSPI"], q["KOSDAQ"]
    day = pd.Timestamp(ks["traded_at"][:10])
    m = S.market.iloc[-420:].copy()
    listing = live_listing()
    uni = listing[listing["code"].isin(S.signals.index)]
    cc = uni["change_code"].value_counts()
    row = {"kospi_close": ks["price"], "kosdaq_close": kq["price"],
           "adv": float(cc.get(1, 0)), "dec": float(cc.get(2, 0)), "flat": float(cc.get(3, 0))}
    if day > m.index[-1]:
        row.update(kospi_amount=m["kospi_amount"].iloc[-1], kosdaq_amount=m["kosdaq_amount"].iloc[-1])
        m.loc[day] = row
    else:
        for k, v in row.items():
            m.loc[m.index[-1], k] = v
    if S.version == "v2":
        # 새 지수는 전 종목 기준: 지금 오른·내린 종목 수와 거래대금
        amt = listing["amount"].fillna(0)
        up, down = listing["change_code"] == 1, listing["change_code"] == 2
        bt = {"adv": float(up.sum()), "dec": float(down.sum()),
              "adv_amt": float(amt[up].sum()), "dec_amt": float(amt[down].sum())}
        raw, score = E.live_v2(S.market, S.breadth, S.bonds, fx.history(),
                               {"date": day, "kospi_close": ks["price"], "kosdaq_close": kq["price"]},
                               bt, S.validation["method"])
    else:
        raw, score = E.components(m)
    last = score.iloc[-1]
    total = float(last.mean())
    is_open = ks.get("status") == "OPEN"
    return {
        "time": ks["traded_at"][11:19], "date": day.strftime("%Y-%m-%d"), "open": is_open,
        "provisional": is_open or day > S.idx.index[-1],
        "score": r(total, 1), "band": E.band_of(total),
        **{f"change_{k}": r(total - float(S.idx["score"].iloc[-n + (1 if day > S.idx.index[-1] else 0)]), 1)
           for k, n in (("1d", 2), ("1w", 6), ("1m", 21))},
        "components": {k: r(last[k], 1) for k in S.keys},
        "raw": {k: r(raw[k].iloc[-1], 4) for k in S.keys},
        "kospi": {"close": r(ks["price"]), "change": r(ks["change"]), "change_pct": r(ks["change_pct"])},
        "kosdaq": {"close": r(kq["price"]), "change": r(kq["change"]), "change_pct": r(kq["change_pct"])},
        "source": "네이버 금융",
    }
