# K-Sentiment Index

**A fear–greed style sentiment index for the Korean stock market — with a backtest that checks whether it actually means anything.**

> **Status:** in development (planned scope: 2 weeks). Live demo, screenshots and backtest results will be added here as they land. Numbers below marked _TBD_ are not yet computed.

<!-- Live demo: TBD · Screenshot: TBD -->

---

## Why

US investors can glance at a fear–greed index to read the market's mood. Korea has no public equivalent. To get a feel for KOSPI/KOSDAQ, you check the index chart, advancing vs. declining stocks, turnover and small-cap momentum on separate sites, then combine them by gut feeling.

Most "sentiment indicators" floating around online also share two problems: the formula is hidden, and nobody shows whether the number ever predicted anything.

This project builds a transparent index from five public market signals, recomputes it over ten years of history without look-ahead bias, and reports what happened to the market after each score range.

## What it does

1. **Daily sentiment score (0–100).** After each trading day it collects market data, scores five signals, and shows today's reading, its band (Extreme Fear → Extreme Greed), how much each signal contributed, and the history next to the KOSPI price.
2. **Backtest page.** Groups every historical day by score band and shows average forward 5 / 20 / 60-day KOSPI returns, compared against the unconditional baseline.
3. **Accounts and alerts.** Signed-in users save rules like "notify me when the score drops below 20" and see triggered alerts in an inbox.

## How the index works

| # | Signal | Definition | High value means |
|---|---|---|---|
| 1 | Breadth | Advancers ÷ (advancers + decliners) across KOSPI + KOSDAQ, 10-day mean | Greed |
| 2 | Momentum | KOSPI close vs. its 125-day moving average (% gap) | Greed |
| 3 | Volatility | KOSPI 20-day realized volatility (scored inversely) | Fear |
| 4 | Risk appetite | KOSDAQ 20-day return − KOSPI 20-day return | Greed |
| 5 | Turnover | 20-day avg. trading value ÷ 120-day avg. trading value | Greed |

- **Normalization:** each signal becomes its percentile rank within the previous 252 trading days. Only data available on that day is used, so there is no look-ahead bias.
- **Relative, not absolute:** because each score is a rank against the trailing year, an extreme raw value can still land mid-range after an extreme year. Example: on 2026-11-16 KOSPI 20-day volatility was 54% annualized (normally 15–20%), yet it scored 40 because the prior year had been even more turbulent.
- **Display:** the web UI deliberately hides these mechanics. It shows plain-language names (Breadth → 오르는 종목 수, Momentum → 주가 흐름, Volatility → 시장 안정감, Risk appetite → 중소형주 분위기, Turnover → 거래 활발함), a five-step level (매우 나쁨 → 매우 좋음, 20 points each) and one sentence per signal. This section is the authoritative definition.
- **Aggregation:** equal-weighted mean of the five scores. Weights are fixed rather than fitted to the backtest, which keeps it from overfitting.
- **Bands:** 0–20 Extreme Fear · 20–40 Fear · 40–60 Neutral · 60–80 Greed · 80–100 Extreme Greed
- **Context metric (not scored):** leader concentration is the share of KOSPI trading value going to the top 10 stocks by market cap. Whether concentration is bullish or bearish is debatable, so it is displayed but left out of the score.

## Validation

Backtest period: 2015 → present. Forward returns are KOSPI close-to-close.

| Score band | Days | Avg. 5d return | Avg. 20d return | Avg. 60d return | % of 20d windows positive |
|---|---|---|---|---|---|
| 0–20 Extreme Fear | TBD | TBD | TBD | TBD | TBD |
| 20–40 Fear | TBD | TBD | TBD | TBD | TBD |
| 40–60 Neutral | TBD | TBD | TBD | TBD | TBD |
| 60–80 Greed | TBD | TBD | TBD | TBD | TBD |
| 80–100 Extreme Greed | TBD | TBD | TBD | TBD | TBD |
| All days (baseline) | TBD | TBD | TBD | TBD | TBD |

**Known limitations:** forward-return windows overlap, so observations are not independent. A single market over about ten years is a small sample. If the bands turn out not to separate, that result is reported as is.

## Architecture

```mermaid
flowchart LR
    KRX[(KRX via pykrx)] -->|daily cron, 18:00 KST| ETL[Python collector]
    ETL --> DB[(MySQL)]
    DB --> CALC[Index + backtest<br/>pandas]
    CALC --> DB
    DB --> API[FastAPI]
    API --> WEB[React + Vite]
```

The web app only reads from MySQL and never calls the data source directly, so a temporary upstream outage doesn't take the site down.

### Data model

| Table | Purpose |
|---|---|
| `users` | Accounts (email, bcrypt password hash) |
| `market_daily` | Raw daily market data: index closes, advancers/decliners, trading value, top-10 share |
| `index_daily` | Final daily score and band |
| `index_components` | Per-signal raw value and score for each day (powers the contribution breakdown) |
| `alert_rules` | User-defined threshold rules |
| `alert_events` | Days on which a rule fired (alert inbox) |

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | React, Vite |
| Backend | Python, FastAPI |
| Computation | pandas |
| Database | MySQL 8 |
| Data source | pykrx (fallback: FinanceDataReader) |
| Scheduling | GitHub Actions cron |
| Auth | Email + password (bcrypt), JWT |

## Getting started

Setup instructions will be added once the backend lands. The frontend skeleton runs today:

```bash
npm install
npm run dev
```

## Roadmap

- [ ] Data ingestion + historical backfill
- [ ] Index calculation
- [ ] Dashboard
- [ ] Backtest page
- [ ] Accounts + alerts
- [ ] Deployment + daily automation
- [ ] Stretch: leader-concentration detail page, 52-week highs/lows signal, email alerts

## Disclaimer

This is an educational project, not investment advice. The index describes market conditions. It does not recommend buying or selling anything.

---

Product requirements (Korean): [docs/PRD.md](docs/PRD.md)
