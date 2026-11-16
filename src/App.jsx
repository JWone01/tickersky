import { useEffect, useState } from 'react'
import './App.css'
import { AnalogChart, Gauge, HistoryChart, PriceChart, Spark } from './charts.jsx'
import { BANDS, SIGNAL_CLASS, bandOf, num, pct, tone, useApi } from './lib.js'

const TABS = [
  { key: 'dash', label: '심리 지수' },
  { key: 'backtest', label: '백테스트' },
  { key: 'picks', label: '종목 신호' },
  { key: 'board', label: '시세판' },
]

export default function App() {
  const [tab, setTab] = useState(() => location.hash.slice(1) || 'dash')
  const [stock, setStock] = useState(null)
  const [reload, setReload] = useState(0)

  useEffect(() => { location.hash = tab }, [tab])

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">K</span>
          <div>
            <b>K-Sentiment</b>
            <small>한국 증시 심리 지수</small>
          </div>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </nav>
        <Refresh onDone={() => setReload((n) => n + 1)} />
      </header>

      <main key={reload}>
        {tab === 'dash' && <Dashboard />}
        {tab === 'backtest' && <Backtest />}
        {tab === 'picks' && <Picks onOpen={setStock} />}
        {tab === 'board' && <Board onOpen={setStock} />}
      </main>

      {stock && <StockModal code={stock} onClose={() => setStock(null)} />}

      <footer className="foot">
        데이터: KRX (FinanceDataReader · pykrx). 투자 권유가 아니며, 지표는 과거 데이터에 기반한 참고용입니다.
      </footer>
    </div>
  )
}

function Refresh({ onDone }) {
  const { data } = useApi('/api/status')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!busy) return
    const t = setInterval(async () => {
      const s = await fetch('/api/status').then((r) => r.json()).catch(() => null)
      if (s && !s.refreshing) { setBusy(false); onDone() }
    }, 3000)
    return () => clearInterval(t)
  }, [busy, onDone])

  const start = async () => {
    setBusy(true)
    await fetch('/api/refresh', { method: 'POST' }).catch(() => setBusy(false))
  }

  return (
    <div className="refresh">
      <span>{data ? `기준일 ${data.asof}` : ''}</span>
      <button onClick={start} disabled={busy}>{busy ? '갱신 중…' : '데이터 갱신'}</button>
    </div>
  )
}

function Loading({ state, children }) {
  if (state.loading && !state.data) return <div className="state">불러오는 중…</div>
  if (state.error) return <div className="state err">데이터를 불러오지 못했습니다 ({state.error.message}). 백엔드 서버가 켜져 있는지 확인하세요.</div>
  return children(state.data)
}

/* ------------------------------------------------------------ 심리 지수 */

function Dashboard() {
  const ov = useApi('/api/overview')
  const [days, setDays] = useState(750)
  const hist = useApi(`/api/history?days=${days}`)
  const an = useApi('/api/analogs')

  return (
    <Loading state={ov}>
      {(d) => (
        <div className="grid">
          <section className="card hero">
            <h2>오늘의 시장 심리</h2>
            <Gauge score={d.score} />
            <div className="score">
              <strong>{d.score.toFixed(1)}</strong>
              <span className="band" style={{ background: bandOf(d.score).color }}>{d.band}</span>
            </div>
            <div className="deltas">
              {[['전일', d.change_1d], ['1주', d.change_1w], ['1개월', d.change_1m]].map(([k, v]) => (
                <div key={k}><small>{k} 대비</small><b className={tone(v)}>{v > 0 ? '+' : ''}{v}</b></div>
              ))}
            </div>
          </section>

          <section className="card">
            <h2>브리핑 <small>{d.asof}</small></h2>
            <ul className="brief">{d.briefing.map((l) => <li key={l}>{l}</li>)}</ul>
            <div className="stance">
              <small>과거 같은 구간 이후 20일 성과</small>
              <b className={tone(d.house_view.excess20)}>
                기준선 대비 {d.house_view.excess20 > 0 ? '+' : ''}{d.house_view.excess20}%p
              </b>
              <span>→ {d.house_view.stance}</span>
            </div>
          </section>

          <section className="card">
            <h2>지수 현황</h2>
            <div className="mkts">
              {[['코스피', d.kospi], ['코스닥', d.kosdaq]].map(([n, m]) => (
                <div key={n} className="mkt">
                  <small>{n}</small>
                  <b>{num(m.close, 2)}</b>
                  <span className={tone(m.change_pct)}>{pct(m.change_pct)}</span>
                  <small>52주 고점 대비 {pct(m.from_high_pct, 1)}</small>
                </div>
              ))}
            </div>
            <dl className="facts">
              <dt>상승 · 보합 · 하락</dt>
              <dd><span className="up">{num(d.breadth.up)}</span> · {num(d.breadth.flat)} · <span className="down">{num(d.breadth.down)}</span></dd>
              <dt>거래대금 (양 시장)</dt>
              <dd>{d.amount.today}조 <small>(20일 평균 {d.amount.avg20}조)</small></dd>
              <dt>코스피 상위 10종목 거래 비중</dt>
              <dd>{d.concentration.top10}%</dd>
            </dl>
            <div className="stack" aria-label="코스피 거래대금 구성">
              {d.concentration.parts.map((p, i) => (
                <span key={p.name} style={{ flex: Math.max(p.share, 0), opacity: 1 - i * 0.22 }} title={`${p.name} ${p.share}%`} />
              ))}
            </div>
            <div className="stack-legend">
              {d.concentration.parts.map((p) => <small key={p.name}>{p.name} {p.share}%</small>)}
            </div>
          </section>

          <section className="card wide">
            <h2>구성 지표 <small>각 지표를 직전 252거래일 내 백분위로 환산 (0 = 공포, 100 = 탐욕)</small></h2>
            <div className="comps">
              {d.components.map((c) => (
                <div key={c.key} className="comp">
                  <div className="comp-head">
                    <b>{c.name}</b>
                    <span>{c.score.toFixed(0)}</span>
                  </div>
                  <div className="bar"><span style={{ width: `${c.score}%`, background: bandOf(c.score).color }} /></div>
                  <small>{c.desc}{c.direction < 0 ? ' · 높을수록 공포' : ''}</small>
                </div>
              ))}
            </div>
          </section>

          <section className="card wide">
            <h2>
              심리 지수 추이
              <span className="seg">
                {[[250, '1년'], [750, '3년'], [1500, '6년'], [3000, '전체']].map(([v, l]) => (
                  <button key={v} className={days === v ? 'on' : ''} onClick={() => setDays(v)}>{l}</button>
                ))}
              </span>
            </h2>
            <div className="legend">
              <span><i style={{ background: 'var(--accent)' }} />심리 지수 (왼쪽)</span>
              <span><i style={{ background: 'var(--muted)' }} />코스피 (오른쪽)</span>
            </div>
            <Loading state={hist}>{(h) => <HistoryChart {...h} />}</Loading>
          </section>

          <section className="card wide">
            <h2>지표 구성이 비슷했던 과거 <small>이후 60거래일 코스피 경로 (시작일 = 100)</small></h2>
            <Loading state={an}>
              {(a) => (
                <div className="analogs">
                  <AnalogChart items={a.items} />
                  <table className="tbl compact">
                    <thead><tr><th>날짜</th><th>당시 점수</th><th>20일 후</th><th>60일 후</th></tr></thead>
                    <tbody>
                      {a.items.map((x) => (
                        <tr key={x.date}>
                          <td>{x.date}</td><td>{x.score}</td>
                          <td className={tone(x.fwd20)}>{pct(x.fwd20, 1)}</td>
                          <td className={tone(x.fwd60)}>{pct(x.fwd60, 1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Loading>
          </section>
        </div>
      )}
    </Loading>
  )
}

/* ------------------------------------------------------------ 백테스트 */

function Backtest() {
  const bt = useApi('/api/backtest')
  return (
    <Loading state={bt}>
      {(d) => {
        const base = d.rows.find((r) => r.band.startsWith('전체'))
        const bands = d.rows.filter((r) => r !== base)
        const max = Math.max(...d.rows.map((r) => Math.abs(r.avg20)))
        return (
          <div className="grid">
            <section className="card wide">
              <h2>구간별 이후 코스피 수익률 <small>{d.start} ~ {d.end} · 종가 기준</small></h2>
              <p className="note">
                매일의 심리 지수를 구간으로 나누고, 그날 이후 5·20·60거래일 코스피 수익률을 평균했습니다.
                지수가 의미가 있다면 구간마다 수익률이 기준선(전체 평균)과 달라야 합니다.
              </p>
              <div className="bt-bars">
                {d.rows.map((r) => {
                  const b = BANDS.find((x) => x.name === r.band)
                  return (
                    <div key={r.band} className="bt-row">
                      <span className="bt-label">{r.band}</span>
                      <div className="bt-track">
                        <span style={{ width: `${(Math.abs(r.avg20) / max) * 100}%`, background: b?.color ?? 'var(--muted)' }} />
                      </div>
                      <b className={tone(r.avg20)}>{pct(r.avg20)}</b>
                    </div>
                  )
                })}
              </div>
              <small className="muted">막대: 20거래일 평균 수익률</small>
            </section>

            <section className="card wide">
              <h2>상세 표</h2>
              <div className="scroll">
                <table className="tbl">
                  <thead>
                    <tr><th>구간</th><th>일수</th><th>5일 후</th><th>20일 후</th><th>60일 후</th><th>20일 상승 확률</th><th>20일 초과수익</th></tr>
                  </thead>
                  <tbody>
                    {[...bands, base].map((r) => (
                      <tr key={r.band} className={r === base ? 'base' : ''}>
                        <td>{r.band}</td>
                        <td>{num(r.days)}</td>
                        <td className={tone(r.avg5)}>{pct(r.avg5)}</td>
                        <td className={tone(r.avg20)}>{pct(r.avg20)}</td>
                        <td className={tone(r.avg60)}>{pct(r.avg60)}</td>
                        <td>{r.win20.toFixed(1)}%</td>
                        <td className={tone(r.avg20 - base.avg20)}>{r === base ? '–' : `${pct(r.avg20 - base.avg20)}p`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note">
                한계: 수익률 구간이 서로 겹쳐 관측치가 독립적이지 않고, 한 시장의 약 10년치라 표본이 작습니다.
                지수 가중치는 백테스트에 맞춰 조정하지 않았습니다.
              </p>
            </section>
          </div>
        )
      }}
    </Loading>
  )
}

/* ------------------------------------------------------------ 종목 신호 */

function Picks({ onOpen }) {
  const p = useApi('/api/picks')
  return (
    <Loading state={p}>
      {(d) => (
        <div className="grid">
          <section className="card wide">
            <h2>신호 분포 <small>{d.asof} · 분석 대상 {d.universe}종목 (시가총액·거래대금 상위)</small></h2>
            <div className="counts">
              {Object.keys(SIGNAL_CLASS).map((k) => (
                <div key={k} className={`count ${SIGNAL_CLASS[k]}`}><small>{k}</small><b>{d.counts[k] ?? 0}</b></div>
              ))}
            </div>
            <p className="note">추세(이동평균 배열)·6개월 모멘텀·코스피 대비 상대강도·변동성을 종목 간 순위로 합산한 점수입니다.</p>
          </section>
          <PickList title="매수 신호 상위" rows={d.buys} onOpen={onOpen} />
          <PickList title="매도 신호 상위" rows={d.sells} onOpen={onOpen} />
          {d.overheated.length > 0 && <PickList title="과열 (RSI 75 이상)" rows={d.overheated} onOpen={onOpen} />}
        </div>
      )}
    </Loading>
  )
}

function PickList({ title, rows, onOpen }) {
  return (
    <section className="card half">
      <h2>{title}</h2>
      <ul className="picks">
        {rows.map((r) => (
          <li key={r.code}>
            <button onClick={() => onOpen(r.code)}>
              <div className="pick-head">
                <b>{r.name}</b>
                <span className={`sig ${SIGNAL_CLASS[r.signal]}`}>{r.signal} {r.score}</span>
              </div>
              <div className="pick-meta">
                <span>{num(r.close)}원</span>
                <span>20일 <em className={tone(r.ret20)}>{pct(r.ret20, 1)}</em></span>
                <span>RSI {r.rsi}</span>
                <Spark data={r.spark} />
              </div>
              <small>{r.reasons[0]}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------ 시세판 */

function Board({ onOpen }) {
  const [market, setMarket] = useState('ALL')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState({ key: 'marcap', dir: -1 })
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])
  const scope = query ? 'all' : 'universe'
  const b = useApi(`/api/board?market=${market}&q=${encodeURIComponent(query)}&scope=${scope}`)

  const cols = [
    ['name', '종목'], ['close', '현재가'], ['change_pct', '등락률'], ['amount', '거래대금(억)'],
    ['marcap', '시총(조)'], ['score', '점수'], ['signal', '신호'],
  ]
  const toggle = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : -1 }))

  return (
    <section className="card wide">
      <h2>
        시세판 {b.data && <small>{b.data.updated} 기준</small>}
        <span className="seg">
          {[['ALL', '전체'], ['KOSPI', '코스피'], ['KOSDAQ', '코스닥']].map(([v, l]) => (
            <button key={v} className={market === v ? 'on' : ''} onClick={() => setMarket(v)}>{l}</button>
          ))}
        </span>
      </h2>
      <input className="search" placeholder="종목명 또는 코드 검색 (전 종목)" value={q} onChange={(e) => setQ(e.target.value)} />
      <Loading state={b}>
        {(d) => {
          const rows = [...d.rows].sort((x, y) => {
            const a = x[sort.key], c = y[sort.key]
            if (a == null) return 1
            if (c == null) return -1
            return (a > c ? 1 : a < c ? -1 : 0) * sort.dir
          })
          return (
            <div className="scroll">
              <table className="tbl board">
                <thead>
                  <tr>
                    {cols.map(([k, l]) => (
                      <th key={k} onClick={() => toggle(k)} className="sortable">
                        {l}{sort.key === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}
                      </th>
                    ))}
                    <th>20일</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.code} onClick={() => onOpen(r.code)}>
                      <td><b>{r.name}</b> <small className="muted">{r.code}</small></td>
                      <td>{num(r.close)}</td>
                      <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                      <td>{num(r.amount)}</td>
                      <td>{num(r.marcap, 2)}</td>
                      <td>{r.score ?? '–'}</td>
                      <td>{r.signal ? <span className={`sig ${SIGNAL_CLASS[r.signal]}`}>{r.signal}</span> : '–'}</td>
                      <td><Spark data={r.spark} w={70} h={22} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <div className="state">검색 결과가 없습니다.</div>}
            </div>
          )
        }}
      </Loading>
    </section>
  )
}

/* ------------------------------------------------------------ 종목 상세 */

function StockModal({ code, onClose }) {
  const s = useApi(`/api/stock/${code}`)
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <button className="close" onClick={onClose} aria-label="닫기">×</button>
        <Loading state={s}>
          {(d) => (
            <>
              <h2>
                {d.name} <small>{d.code} · {d.market}</small>
              </h2>
              <div className="mkt inline">
                <b>{num(d.close)}원</b>
                <span className={tone(d.change_pct)}>{pct(d.change_pct)}</span>
                {d.marcap != null && <small>시총 {num(d.marcap, 2)}조</small>}
                {d.signal && <span className={`sig ${SIGNAL_CLASS[d.signal.signal]}`}>{d.signal.signal} {d.signal.score?.toFixed(0)}</span>}
              </div>
              <div className="legend">
                <span><i style={{ background: 'var(--text)' }} />종가</span>
                <span><i style={{ background: 'var(--fear-1)' }} />20일선</span>
                <span><i style={{ background: 'var(--greed-1)' }} />60일선</span>
                <span><i style={{ background: 'var(--accent)' }} />120일선</span>
              </div>
              <PriceChart
                dates={d.dates}
                series={[
                  { name: 'ma120', data: d.ma120, color: 'var(--accent)' },
                  { name: 'ma60', data: d.ma60, color: 'var(--greed-1)' },
                  { name: 'ma20', data: d.ma20, color: 'var(--fear-1)' },
                  { name: 'close', data: d.close_series, color: 'var(--text)', width: 1.6 },
                ]}
              />
              {d.signal ? (
                <>
                  <dl className="facts cols">
                    <dt>20일 수익률</dt><dd className={tone(d.signal.ret20)}>{pct(d.signal.ret20, 1)}</dd>
                    <dt>6개월 모멘텀</dt><dd className={tone(d.signal.mom6)}>{pct(d.signal.mom6, 1)}</dd>
                    <dt>코스피 대비 3개월</dt><dd className={tone(d.signal.rs3)}>{pct(d.signal.rs3, 1)}</dd>
                    <dt>RSI(14)</dt><dd>{d.signal.rsi}</dd>
                    <dt>60일 변동성</dt><dd>{d.signal.vol60}%</dd>
                    <dt>52주 고점 대비</dt><dd>{pct(d.signal.from_high, 1)}</dd>
                  </dl>
                  <h3>판단 근거</h3>
                  <ul className="brief">{d.signal.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </>
              ) : (
                <p className="note">분석 대상(시가총액·거래대금 상위) 밖의 종목이라 신호를 계산하지 않았습니다.</p>
              )}
            </>
          )}
        </Loading>
      </div>
    </div>
  )
}
