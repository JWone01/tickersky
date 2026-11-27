"""수집 → 계산 → DB 저장을 한 번에 실행한다.

    .venv/bin/python -m backend.pipeline
"""
import json
import os
import time

import pandas as pd

from . import collect, engine, krx
from .db import engine as db
from .env import load_env


def _update_v2():
    """올해치만 다시 받아 기존 저장본에 이어 붙이고, 두 지수를 검증해 홈에 쓸 지수를 정한다."""
    from datetime import date
    from . import krx_daily, macro, validate_index
    year = date.today().year
    krx_daily.fetch_year(year)
    for table, fetch in (("bond_daily", lambda: macro.fetch(year)), ("foreign_daily", lambda: macro.foreign_flows(year))):
        new = fetch()
        old = pd.read_sql(f"select * from {table}", db, parse_dates=["date"]).set_index("date")
        both = pd.concat([old[old.index < new.index.min()], new]).sort_index()
        with db.begin() as conn:
            both.reset_index().to_sql(table, conn, if_exists="replace", index=False)
    res, chosen, raw2 = validate_index.run()
    validate_index.save(res, chosen, raw2)
    print(f"     새 지수 {'사용' if res['adopt_v2'] else '보류(기존 지수 유지)'} · 변환 {res['method']}")


def main():
    load_env()
    t0 = time.time()
    print("1/5 지수·종목 목록 수집")
    indices = collect.fetch_indices()
    listing = collect.fetch_listing()
    if len(listing) < 1000:  # KRX 목록이 비어 오는 날(가격이 모두 '-')은 네이버 목록으로 대신한다
        print("  KRX 전 종목 목록이 비어 있어 네이버 금융 목록을 씁니다")
        listing = collect.fetch_listing_live().drop(columns=["traded_at"])
    universe = collect.universe_from(listing)
    listing["in_universe"] = listing["code"].isin(universe["code"]).astype(int)

    print(f"2/5 분석 대상 {len(universe)}종목 일봉 수집")
    prices = collect.fetch_prices(universe["code"].tolist())

    print("3/5 심리 지수 계산")
    market = engine.market_frame(indices, prices)
    raw, score = engine.components(market)
    idx = engine.index_series(score)

    print("4/5 종목 신호 계산")
    names = listing.set_index("code")["name"]
    signals = engine.stock_signals(prices, names, market["kospi_close"])
    signals["reasons"] = signals["reasons"].map(lambda r: json.dumps(r, ensure_ascii=False))

    asof = market.index[-1].strftime("%Y-%m-%d")
    day = lambda n: market.index[-n].strftime("%Y-%m-%d")
    extras, fund, flows = {}, None, None
    if krx.enabled():
        print("   + KRX 보강 데이터 (요청마다 1초 간격, 2분 정도 걸림)")
        fund = krx.stock_fundamentals(asof, day(252))
        flows = krx.stock_flows(day(20), asof)
        print(f"     종목 재무: {'없음' if fund is None else f'{len(fund)}종목'} · "
              f"종목 수급: {'없음' if flows is None else f'{len(flows)}종목'}")
        extras = {
            "fundamentals_all": fund,  # 전 종목 PER·PBR·EPS·BPS (내 주식 가치 진단용, 대상 밖 종목 포함)
            "investor_flows": krx.investor_flows(),
            "market_valuation": krx.index_valuation(),
            "sector_changes": krx.sector_changes(asof),
            "shorting_daily": krx.shorting(),
        }
        for name, df in extras.items():
            print(f"     {name}: {'없음' if df is None else f'{len(df)}행'}")

    marcap = listing.set_index("code")["marcap"]
    signals = engine.attractiveness(signals, fund, flows, marcap)
    history = signals[["code", "total_score", "chart_score"]
                      + [k for k in ("fin_score", "flow_score") if k in signals.columns]].copy()
    history.insert(0, "date", asof)

    print("5/5 DB 저장")
    comp_long = pd.concat([
        pd.DataFrame({"date": raw.index, "signal": key,
                      "raw": raw[key].values, "score": score[key].values})
        for key, *_ in engine.SIGNALS
    ])
    with db.begin() as conn:
        listing.to_sql("stocks", conn, if_exists="replace", index=False)
        prices.to_sql("stock_prices", conn, if_exists="replace", index=False, chunksize=20000)
        market.reset_index().to_sql("market_daily", conn, if_exists="replace", index=False)
        comp_long.to_sql("index_components", conn, if_exists="replace", index=False)
        idx.reset_index().to_sql("index_daily", conn, if_exists="replace", index=False)
        signals.to_sql("stock_signals", conn, if_exists="replace", index=False)
        for name, df in extras.items():
            if df is not None:  # 실패한 항목은 지난번 저장본을 그대로 둔다
                df.to_sql(name, conn, if_exists="replace", index=False)
        # 종목 점수 이력: 같은 날짜를 다시 계산하면 덮어쓴다
        try:
            conn.exec_driver_sql("delete from stock_score_history where date = ?", (asof,))
        except Exception:
            pass  # 첫 실행이면 테이블이 없다
        history.to_sql("stock_score_history", conn, if_exists="append", index=False)

    if krx.enabled() and os.environ.get("PIPELINE_SKIP_V2") != "1":  # 자동 수집에서는 건너뜀 (쓰지 않는 후보 지수)
        print("   + 새 지수(CNN 구조 참고): 올해 전 종목 시세·채권 금리·외국인 수급을 이어 받고 검증")
        try:
            _update_v2()
        except Exception as e:  # 새 지수가 실패해도 기존 지수는 그대로 쓴다
            print(f"     새 지수 갱신 실패: {str(e)[:120]}")

    last = idx.iloc[-1]
    print(f"완료 ({time.time() - t0:.0f}초). {idx.index[-1]:%Y-%m-%d} 지수 {last.score:.1f} {last.band}"
          f" · KRX 보강 데이터 {'사용' if extras else '미사용(KRX_ID·KRX_PW 없음)'}")


if __name__ == "__main__":
    main()
