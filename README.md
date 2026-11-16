# K-Sentiment Index

**A fear–greed style sentiment index for the Korean stock market, with a backtest that checks whether it actually means anything.**

> **Status (2026-11-17):** runs locally end to end (data collection → index → API → web UI). Not deployed yet, and daily collection is still triggered by hand. One known data bias in the Breadth signal is being fixed (see [Known limitations](#known-limitations)).

### Result in one paragraph

From 2015-03 to 2026-11 (2,871 trading days), **no sentiment band was followed by a 20-day KOSPI return that differs clearly from the all-days baseline.** Every band's gap is within about two standard errors. The one hint is in the tails: after Extreme Fear the market was up 20 days later 66% of the time, versus 46% after Extreme Greed (baseline 56%), but those two bands hold only about 8 and 5 independent 20-day windows. So the index is useful as a **summary of today's mood**, not as a forecast. The web UI says this in plain language.

---

## Why

US investors can glance at a fear–greed index to read the market's mood. Korea has no public equivalent. To get a feel for KOSPI/KOSDAQ, you check the index chart, advancing vs. declining stocks, turnover and small-cap momentum on separate sites, then combine them by gut feeling.

Most "sentiment indicators" floating around online also share two problems: the formula is hidden, and nobody shows whether the number ever predicted anything.

This project builds a transparent index from five public market signals, recomputes it over ten years of history, and reports what happened to the market after each score range, including when the answer is "nothing special".

## What it does

The web UI is in Korean and written for everyday retail investors: no jargon, five-step labels and one plain sentence per signal. The exact definitions live in this README.

| Tab | What it shows |
|---|---|
| 오늘의 시장 (Today) | Gauge with today's score and band, a four-line briefing, KOSPI/KOSDAQ close, advancers vs. decliners, the five signals in plain language, score history next to KOSPI, and the 10 most similar past days with what KOSPI did next |
| 과거 검증 (Backtest) | Average 1-week / 1-month / 3-month KOSPI return after each band, win rate, and whether each band differs clearly from the baseline or is within chance |
| 종목 흐름 (Stock trends) | Top ~180 stocks by market cap grouped into five **descriptive** trend labels (강한 상승세 → 강한 약세) based on moving-average alignment, 6-month return and relative strength vs. KOSPI. These describe the past trend only. They are not buy/sell calls and have not been backtested. |
| 오늘의 시장 → KRX extras | Four optional cards, shown only when a KRX account is configured: **who bought and sold** (net buying by foreigners, institutions and individuals, today and over 20 days), **is the market cheap or expensive** (KOSPI price-to-book vs. its own history since 2015, plus P/E and dividend yield), **which sectors moved** (KOSPI sector indices, today and 1 week), and **short-selling activity** (short-sale value as a share of total trading value, last year). None of these feed the score. |
| 시세 (Market board) | All listed stocks with search and sort; click any stock for a one-year chart with 20/60/120-day averages |

## How the index works

| # | Signal | Definition | High value means | UI name |
|---|---|---|---|---|
| 1 | Breadth | Advancers ÷ (advancers + decliners), 10-day mean. **Currently computed over the ~180-stock universe, not the whole market (see limitations).** | Greed | 오르는 종목 수 |
| 2 | Momentum | KOSPI close vs. its 125-day moving average (% gap) | Greed | 주가 흐름 |
| 3 | Volatility | KOSPI 20-day realized volatility, annualized (scored inversely) | Fear | 시장 안정감 |
| 4 | Risk appetite | KOSDAQ 20-day return − KOSPI 20-day return | Greed | 중소형주 분위기 |
| 5 | Turnover | 20-day avg. trading value ÷ 120-day avg. trading value | Greed | 거래 활발함 |

- **Normalization:** each signal becomes its percentile rank within the trailing 252 trading days, using only data available on that day.
- **Relative, not absolute:** because each score is a rank against the trailing year, an extreme raw value can still land mid-range after an extreme year. Example: on 2026-11-16 KOSPI 20-day volatility was 54% annualized (normally 15–20%), yet it scored 40 because the prior year had been even more turbulent.
- **Aggregation:** equal-weighted mean of the five scores. Weights are fixed rather than fitted to the backtest, which keeps them from being overfit.
- **Bands:** 0–20 Extreme Fear · 20–40 Fear · 40–60 Neutral · 60–80 Greed · 80–100 Extreme Greed
- **Display:** the UI shows each signal as a five-step level (매우 나쁨 → 매우 좋음, 20 points each) plus one sentence, not the percentile.
- **Context metric (not scored):** share of KOSPI trading value going to the top 10 stocks by market cap. Whether concentration is bullish or bearish is debatable, so it stays out of the score.

## Validation

Period: 2015-03-06 → 2026-11-16, KOSPI close-to-close forward returns.

| Band | Days | Avg. 5d | Avg. 20d | Avg. 60d | 20d win rate | Indep. 20d windows | Gap vs. baseline (20d) | Clear? |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 0–20 Extreme Fear | 163 | +0.36% | +1.20% | +0.58% | 65.6% | 8.2 | +0.27 pp | No |
| 20–40 Fear | 743 | −0.04% | +0.40% | +1.40% | 54.5% | 36.1 | −0.52 pp | No |
| 40–60 Neutral | 1,051 | +0.27% | +1.14% | +3.79% | 56.5% | 52.5 | +0.22 pp | No |
| 60–80 Greed | 811 | +0.40% | +1.00% | +3.92% | 57.3% | 40.5 | +0.07 pp | No |
| 80–100 Extreme Greed | 103 | +0.01% | +1.31% | +2.97% | 45.6% | 5.2 | +0.39 pp | No |
| **All days (baseline)** | 2,871 | +0.22% | +0.92% | +3.03% | 56.4% | 142.6 | – | – |

**How "Clear?" is decided:** 20-day windows overlap, so a band with *n* days is treated as only *n* ÷ 20 independent observations. A gap counts as clear when it exceeds two standard errors (std. of the band's 20-day returns ÷ √(n ÷ 20)). This is deliberately conservative. The same rule drives the wording in the UI briefing ("평소와 뚜렷한 차이는 없었어요").

**Similar-days panel:** the UI also lists the 10 past days whose five signal scores were closest to today's. With 10 cases the sampling error is about ±16 percentage points, so the briefing only calls the result different when it is more than 20 points away from the 56% baseline win rate.

## Known limitations

1. **Breadth uses a survivorship-biased universe (fix pending).** Advancers/decliners are counted over today's top 120 KOSPI + top 60 KOSDAQ stocks by market cap, applied back to 2015. Choosing stocks by 2026 market cap leaks future information into the past and excludes delisted names. The fix is to use whole-market daily advance/decline counts; the data source for that history is being evaluated. The validation table above will be recomputed afterwards.
2. **Small, overlapping sample.** One market, about ten years, overlapping forward windows. The extreme bands have only 5–8 independent observations.
3. **Stock trend labels are not validated.** They summarize past price behavior and carry no backtest.
4. **No automated tests or CI yet.**
5. **`POST /api/refresh` is unauthenticated.** It must be protected or removed before any public deployment.
6. **KRX extras are untested against live data.** They were built from the pykrx documentation and checked with mock responses in the documented format, because no KRX account was available during development. The first run with real credentials should be checked. Sector cards rely on filtering out non-sector indices by name. The valuation card uses price-to-book because KOSPI P/E swings with earnings cycles. Short-selling was banned from 2023-11-06 to 2025-03-30, so that period shows near-zero values.
7. **Data licensing.** Prices come from public KRX data through FinanceDataReader/pykrx, which is fine for personal and educational use. Redistributing KRX market data in a public or commercial service requires a separate KRX data license.

## Changes from the original plan

The original plan is in [docs/PRD.md](docs/PRD.md). What actually shipped differs as follows:

| Plan | Now | Note |
|---|---|---|
| pykrx as the main data source | FinanceDataReader is the main source; pykrx is optional | pykrx needs a KRX login, so it only adds the extra cards when `KRX_ID`/`KRX_PW` are set |
| MySQL 8 | SQLite file by default; MySQL via `DATABASE_URL` | No database server needed to run locally |
| Daily GitHub Actions cron at 18:00 KST | Manual: the refresh button or the CLI command | Scheduling is still on the roadmap |
| Accounts and alerts | Not started | Deferred |
| (not planned) | Stock trend and market board tabs | Added during development; kept strictly descriptive because the PRD rules out buy/sell recommendations |

## Architecture

```mermaid
flowchart LR
    SRC[(KRX public data<br/>via FinanceDataReader)] -->|manual refresh / CLI| ETL[Python collector]
    KRX2[(pykrx, optional)] --> ETL
    ETL --> CALC[Index, backtest,<br/>stock trends · pandas]
    CALC --> DB[(SQLite or MySQL)]
    DB --> API[FastAPI :5281]
    API --> WEB[React + Vite :5280]
```

The API reads stored results from the database. The only live call is the market board's current-price list, cached for 60 seconds, which falls back to the last stored copy if the source is down.

### Data model

| Table | Purpose |
|---|---|
| `market_daily` | KOSPI/KOSDAQ close and trading value, advancers/decliners per day |
| `index_components` | Raw value and 0–100 score of each signal per day |
| `index_daily` | Final daily score and band |
| `stocks` | Latest listing of all KOSPI/KOSDAQ stocks (price, change, market cap) |
| `stock_prices` | Daily OHLCV for the analysis universe (~180 stocks) since 2013 |
| `stock_signals` | Latest trend label, score and plain-language reasons per stock |
| `investor_flows` | Net buying by foreigners/institutions/individuals, last 60 days (KRX login) |
| `market_valuation` | KOSPI P/E, P/B, dividend yield per day since 2015 (KRX login) |
| `sector_changes` | KOSPI sector index change, latest day and 1 week (KRX login) |
| `shorting_daily` | KOSPI/KOSDAQ short-sale value per day since 2019, published by KRX with a 2-day lag (KRX login) |

### API

`GET /api/overview` · `/api/extras` · `/api/history?days=` · `/api/analogs` · `/api/backtest` · `/api/picks` · `/api/board?market=&q=` · `/api/stock/{code}` · `/api/status` · `POST /api/refresh`

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 19, Vite, hand-written SVG charts |
| Backend | Python, FastAPI |
| Computation | pandas, NumPy |
| Database | SQLite (default) or MySQL via SQLAlchemy |
| Data source | FinanceDataReader (pykrx optional) |

## Getting started

Requires Python 3.11+ and Node 20+.

```bash
# 1. Backend dependencies
python -m venv .venv
.venv/bin/pip install -r requirements.txt

# 2. Build the database (downloads ~10 years of data, takes a few minutes)
.venv/bin/python -m backend.pipeline

# 3. Run the API
.venv/bin/uvicorn backend.api:app --port 5281

# 4. Run the web app in another terminal, then open http://127.0.0.1:5280
npm install
npm run dev
```

Optional settings are listed in `.env.sample`. Copy it to `.env` to use them.

## Roadmap

- [x] Data collection and historical backfill
- [x] Index calculation
- [x] Dashboard
- [x] Backtest page with a significance check
- [x] KRX extras: investor flows, valuation, sectors, short-selling (needs a live check)
- [ ] Recompute Breadth from whole-market advance/decline data
- [ ] Tests for the index engine
- [ ] Protect the refresh endpoint, schedule daily collection, deploy
- [ ] Accounts and alerts
- [ ] Screenshots and live demo link in this README

## Disclaimer

This is an educational project, not investment advice. The index and the stock trend labels describe past and current market conditions. They do not recommend buying or selling any security.
