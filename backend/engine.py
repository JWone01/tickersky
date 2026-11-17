"""심리 지수, 백테스트, 닮은 날, 종목 신호 계산.

모든 계산은 그날까지의 데이터만 쓴다(look-ahead 없음). 백테스트의 '이후 수익률'만 미래를 본다.
"""
import numpy as np
import pandas as pd

BANDS = [
    (0, 20, "극단적 공포"),
    (20, 40, "공포"),
    (40, 60, "중립"),
    (60, 80, "탐욕"),
    (80, 101, "극단적 탐욕"),
]
BAND_NAMES = [b[2] for b in BANDS]

# (키, 이름, 설명, 방향) 방향 -1이면 값이 높을수록 공포
SIGNALS = [
    ("breadth", "시장 폭", "상승 종목 비율, 10일 평균", 1),
    ("momentum", "모멘텀", "코스피의 125일 이동평균 대비 괴리율", 1),
    ("volatility", "변동성", "코스피 20일 실현 변동성(높을수록 공포)", -1),
    ("risk_appetite", "위험 선호", "코스닥 20일 수익률 − 코스피 20일 수익률", 1),
    ("turnover", "거래 열기", "20일 평균 거래대금 ÷ 120일 평균", 1),
]
HORIZONS = (5, 20, 60)


def band_of(score):
    for lo, hi, name in BANDS:
        if lo <= score < hi:
            return name
    return BANDS[-1][2]


def trailing_pct(values, win=252, minp=120):
    """각 날짜의 값이 직전 win일(당일 포함) 안에서 몇 백분위인지. 미래 값은 보지 않는다."""
    v = np.asarray(values, dtype=float)
    out = np.full(len(v), np.nan)
    for i in range(len(v)):
        if np.isnan(v[i]):
            continue
        w = v[max(0, i - win + 1): i + 1]
        w = w[~np.isnan(w)]
        if len(w) < minp:
            continue
        out[i] = ((w < v[i]).sum() + 0.5 * ((w == v[i]).sum() - 1)) / (len(w) - 1) * 100
    return out


# ---------------------------------------------------------------- 시장 데이터

def market_frame(indices, prices):
    close = prices.pivot(index="date", columns="code", values="close").sort_index()
    ret = close.pct_change(fill_method=None)
    m = indices.copy()
    m["adv"] = (ret > 0).sum(axis=1)
    m["dec"] = (ret < 0).sum(axis=1)
    m["flat"] = (ret == 0).sum(axis=1)
    return m.dropna(subset=["kospi_close"])


def components(m):
    k = m["kospi_close"]
    amt = m["kospi_amount"] + m["kosdaq_amount"]
    raw = pd.DataFrame({
        "breadth": (m["adv"] / (m["adv"] + m["dec"])).rolling(10).mean(),
        "momentum": k / k.rolling(125).mean() - 1,
        "volatility": np.log(k).diff().rolling(20).std() * np.sqrt(252),
        "risk_appetite": m["kosdaq_close"].pct_change(20) - k.pct_change(20),
        "turnover": amt.rolling(20).mean() / amt.rolling(120).mean(),
    })
    score = pd.DataFrame(index=raw.index)
    for key, _, _, direction in SIGNALS:
        pct = trailing_pct(raw[key].values)
        score[key] = pct if direction > 0 else 100 - pct
    valid = score.notna().all(axis=1)
    return raw[valid], score[valid]


def index_series(score):
    idx = pd.DataFrame({"score": score.mean(axis=1)})
    idx["band"] = idx["score"].map(band_of)
    return idx


# ---------------------------------------------------------------- 검증

def backtest(idx, kospi):
    """구간별 이후 수익률. 'clear'는 기준선과의 20일 차이가 우연으로 보기 어려운지(약 2 표준오차 이상).

    20일 수익률 구간은 서로 겹치므로, 독립 표본 수를 '일수 ÷ 20'으로 보수적으로 잡는다.
    """
    df = idx.join(kospi.rename("k"))
    for h in HORIZONS:
        df[f"f{h}"] = df["k"].shift(-h) / df["k"] - 1
    rows = []
    for name, g in [(n, df[df["band"] == n]) for n in BAND_NAMES] + [("전체 (기준선)", df)]:
        row = {"band": name, "days": int(len(g))}
        for h in HORIZONS:
            r = g[f"f{h}"].dropna()
            row[f"avg{h}"] = float(r.mean() * 100) if len(r) else None
        r20 = g["f20"].dropna()
        row["win20"] = float((r20 > 0).mean() * 100) if len(r20) else None
        row["sd20"] = float(r20.std() * 100) if len(r20) > 1 else None
        row["n_eff"] = round(len(r20) / 20, 1)
        rows.append(row)
    base = rows[-1]
    for row in rows[:-1]:
        if row["sd20"] and row["n_eff"] >= 1:
            se = row["sd20"] / np.sqrt(row["n_eff"])
            row["excess20"] = row["avg20"] - base["avg20"]
            row["clear"] = bool(abs(row["excess20"]) >= 2 * se)
        else:
            row["excess20"], row["clear"] = None, False
    base["excess20"], base["clear"] = 0.0, None
    return rows


def analogs(score, kospi, n=10, horizon=60, gap=20):
    """오늘의 지표 5개 점수와 가장 가까운 과거 날짜 n개, 그리고 그 뒤 horizon일 코스피 경로."""
    k = kospi.reindex(score.index)
    X = score.values
    today = X[-1]
    last_ok = len(X) - horizon - 1
    dist = np.sqrt(((X[: last_ok + 1] - today) ** 2).sum(axis=1))
    picked = []
    for i in np.argsort(dist):
        if all(abs(i - j) > gap for j in picked):
            picked.append(int(i))
        if len(picked) == n:
            break
    out = []
    for i in picked:
        path = (k.iloc[i: i + horizon + 1] / k.iloc[i] * 100).round(2).tolist()
        out.append({
            "date": score.index[i].strftime("%Y-%m-%d"),
            "distance": round(float(dist[i]), 1),
            "score": round(float(X[i].mean()), 1),
            "fwd20": round(path[20] - 100, 2),
            "fwd60": round(path[horizon] - 100, 2),
            "path": path,
        })
    return out


def house_view(score_today, bt):
    """현재 구간이 과거에 기준선과 뚜렷하게 달랐는지. 매매 판단은 하지 않는다."""
    band = band_of(score_today)
    row = next(r for r in bt if r["band"] == band)
    base = bt[-1]
    return {"band": band, "band_stats": row, "base_stats": base,
            "excess20": round(row["excess20"] or 0, 2), "clear": row["clear"]}


# ---------------------------------------------------------------- 종목 신호

def _rsi(close, n=14):
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn)


def _pct_rank(s):
    return s.rank(pct=True) * 100


def stock_signals(prices, names, kospi):
    rows = []
    for code, g in prices.groupby("code"):
        g = g.sort_values("date")
        if len(g) < 260:
            continue
        c = g["close"].reset_index(drop=True)
        v = g["volume"].reset_index(drop=True).astype(float)
        last_date = g["date"].iloc[-1]
        kpos = kospi.index.get_indexer([last_date])[0]
        if kpos < 63:
            continue
        ma20, ma60, ma120 = (c.rolling(n).mean().iloc[-1] for n in (20, 60, 120))
        rows.append({
            "code": code,
            "close": float(c.iloc[-1]),
            "ret1": float(c.iloc[-1] / c.iloc[-2] - 1) * 100,
            "ret20": float(c.iloc[-1] / c.iloc[-21] - 1) * 100,
            "ma20": float(ma20), "ma60": float(ma60), "ma120": float(ma120),
            "rsi": float(_rsi(c).iloc[-1]),
            "mom6": float(c.iloc[-22] / c.iloc[-148] - 1) * 100,
            "rs3": float((c.iloc[-1] / c.iloc[-64] - 1) - (kospi.iloc[kpos] / kospi.iloc[kpos - 63] - 1)) * 100,
            "vol60": float(np.log(c).diff().iloc[-60:].std() * np.sqrt(252)) * 100,
            "from_high": float(c.iloc[-1] / c.iloc[-252:].max() - 1) * 100,
            "high52": float(c.iloc[-252:].max()),
            "low52": float(c.iloc[-252:].min()),
            "vol_ratio": float(v.iloc[-20:].mean() / v.iloc[-120:].mean()) if v.iloc[-120:].mean() > 0 else np.nan,
        })
    df = pd.DataFrame(rows).set_index("code")
    df["trend"] = 25 * ((df.close > df.ma20).astype(int) + (df.close > df.ma60) +
                        (df.ma20 > df.ma60) + (df.ma60 > df.ma120))
    df["mom_rank"] = _pct_rank(df["mom6"])
    df["rs_rank"] = _pct_rank(df["rs3"])
    df["vol_rank"] = _pct_rank(df["vol60"])
    df["score"] = 0.35 * df.trend + 0.35 * df.mom_rank + 0.30 * df.rs_rank
    sig = df.apply(_signal, axis=1, result_type="expand")
    df["signal"], df["reasons"] = sig[0], sig[1]
    df["name"] = names.reindex(df.index)
    return df.reset_index()


TREND_LABELS = ["강한 상승세", "상승세", "횡보", "약세", "강한 약세"]


def _signal(r):
    """종목 점수를 추세 묘사 라벨로 바꾼다. 매수·매도 권유가 아니다."""
    s = r.score
    sig = ("강한 상승세" if s >= 80 else "상승세" if s >= 65 else "횡보" if s >= 45
           else "약세" if s >= 30 else "강한 약세")
    why = []
    if r.trend == 100:
        why.append("지금은 짧은·긴 평균 주가선이 위에서부터 차례로 놓인 상승 추세예요")
    elif r.close < r.ma60 and r.ma60 < r.ma120:
        why.append("석 달·반년 평균 주가 아래로 내려간 하락 추세예요")
    elif r.close < r.ma60:
        why.append("최근 석 달 평균 주가 아래로 떨어졌어요")
    else:
        why.append("석 달 평균 주가 위에서 버티고 있어요")
    top = 100 - r.mom_rank
    rank = f"상위 {top:.0f}%" if top <= 50 else f"하위 {r.mom_rank:.0f}%"
    # 6개월 흐름은 최근 한 달을 뺀 값이라(짧은 반짝 움직임 제외) 최근 한 달을 따로 적어 서로 어긋나 보이지 않게 한다
    why.append(f"6개월 전부터 한 달 전까지 {r.mom6:+.1f}%로, 분석 종목 중 {rank}예요")
    why.append(f"최근 한 달은 {r.ret20:+.1f}% {'올랐어요' if r.ret20 > 0 else '내렸어요' if r.ret20 < 0 else '그대로예요'}")
    why.append(f"최근 3개월 코스피보다 {abs(r.rs3):.1f}% {'더 올랐어요' if r.rs3 > 0 else '부진했어요'}")
    if r.rsi >= 75:
        why.insert(0, "최근 짧은 기간에 빠르게 올랐어요")
    elif r.rsi <= 30:
        why.insert(0, "최근 짧은 기간에 빠르게 내렸어요")
    if r.vol_rank >= 85:
        why.append("다른 종목보다 주가가 크게 출렁이는 편이에요")
    if r.from_high > -5:
        why.append("1년 중 가장 높은 가격 근처예요")
    elif r.from_high < -35:
        why.append(f"1년 최고가보다 {abs(r.from_high):.0f}% 낮아요")
    return sig, why


# ---------------------------------------------------------------- 투자매력도

GRADES = [(90, "A+"), (80, "A"), (70, "B+"), (60, "B"), (50, "C+"), (40, "C"), (30, "C-"), (0, "D")]


def grade_of(score):
    return next(g for cut, g in GRADES if score >= cut)


def _rank(s, higher_better=True):
    """분석 대상 안에서의 백분위(0~100). 값이 없으면 중간(50)으로 본다."""
    r = s.rank(pct=True, ascending=higher_better) * 100
    return r.fillna(50)


def attractiveness(sig, fund=None, flows=None, marcap=None):
    """종목별 재무·차트·수급 점수와 종합 점수, 등급, 순위.

    - 각 지표를 분석 대상 종목 안에서의 백분위로 바꿔 평균한다(높을수록 좋음).
    - 재무: PER(낮을수록), PBR(낮을수록), ROE, EPS 1년 증가율, 배당수익률
      적자(EPS ≤ 0)면 PER 점수 0.
    - 차트: 이동평균 배열, 6개월 수익률, 코스피 대비 3개월 상대강도, 최근 거래량 증가
    - 수급: 최근 20거래일 외국인·기관 순매수 금액 ÷ 시가총액
    - 종합: 데이터가 있는 분석 점수들의 단순 평균. 가중치는 결과에 맞춰 조정하지 않았다.
    """
    df = sig.set_index("code").copy() if "code" in sig.columns else sig.copy()

    df["r_vol"] = _rank(df["vol_ratio"])
    df["chart_score"] = df[["trend", "mom_rank", "rs_rank", "r_vol"]].mean(axis=1)

    parts = ["chart_score"]
    if fund is not None:
        f = fund.set_index("code").reindex(df.index)
        df[["per", "pbr", "div", "eps", "bps", "eps_1y"]] = f[["per", "pbr", "div", "eps", "bps", "eps_1y"]]
        profit = (df["eps"] > 0) & (df["per"] > 0)
        df["roe"] = np.where(df["bps"] > 0, df["eps"] / df["bps"] * 100, np.nan)
        df["eps_growth"] = np.where(df["eps_1y"] > 0, (df["eps"] / df["eps_1y"] - 1) * 100, np.nan)
        df["r_per"] = _rank(df["per"].where(profit), higher_better=False).where(profit, 0)
        df["r_pbr"] = _rank(df["pbr"].where(df["pbr"] > 0), higher_better=False)
        df["r_roe"] = _rank(df["roe"])
        df["r_growth"] = _rank(df["eps_growth"])
        df["r_div"] = _rank(df["div"])
        df["fin_score"] = df[["r_per", "r_pbr", "r_roe", "r_growth", "r_div"]].mean(axis=1)
        parts.append("fin_score")

    if flows is not None and marcap is not None:
        fl = flows.set_index("code").reindex(df.index)
        cap = marcap.reindex(df.index)
        for k in ("foreign_20d", "inst_20d", "foreign_1d", "inst_1d"):
            df[k] = fl[k] if k in fl.columns else np.nan
        df["flow_pct"] = (df["foreign_20d"].fillna(0) + df["inst_20d"].fillna(0)) / cap * 100
        df["r_foreign"] = _rank(df["foreign_20d"] / cap)
        df["r_inst"] = _rank(df["inst_20d"] / cap)
        df["flow_score"] = df[["r_foreign", "r_inst"]].mean(axis=1)
        parts.append("flow_score")

    df["total_score"] = df[parts].mean(axis=1)
    df["grade"] = df["total_score"].map(grade_of)
    df["rank"] = df["total_score"].rank(ascending=False, method="min").astype(int)
    df["rank_of"] = len(df)
    return df.reset_index()
