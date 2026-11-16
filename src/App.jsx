import { useEffect, useState } from 'react'
import './App.css'
import { AnalogChart, Gauge, HistoryChart, MiniLine, PriceChart, Spark } from './charts.jsx'
import { BANDS, SIGNAL_CLASS, bandOf, num, pct, tone, useApi } from './lib.js'

const TABS = [
  { key: 'dash', label: '오늘의 시장' },
  { key: 'picks', label: '종목 흐름' },
  { key: 'board', label: '시세' },
  { key: 'backtest', label: '과거 검증' },
]

// 심리 상태 한 줄 설명
const MOOD = {
  '극단적 공포': '투자자들이 크게 겁먹은 상태예요',
  공포: '투자자들이 조심스러워하고 있어요',
  중립: '한쪽으로 쏠리지 않은 차분한 상태예요',
  탐욕: '투자자들이 낙관적인 분위기예요',
  '극단적 탐욕': '시장이 과열된 상태예요',
}

// 구성 지표를 일반 투자자 말로 바꾼 것 (계산 방식은 README 참고)
const LEVEL = ['매우 나쁨', '나쁨', '보통', '좋음', '매우 좋음']
const levelOf = (s) => LEVEL[Math.min(4, Math.floor(s / 20))]
const PLAIN = {
  breadth: {
    name: '오르는 종목 수',
    text: (raw) => {
      const up = Math.round(raw * 100)
      return up >= 50
        ? `최근 열흘 동안 오른 종목이 내린 종목보다 많았어요 (오른 종목 ${up}%)`
        : `최근 열흘 동안 내린 종목이 더 많았어요 (오른 종목 ${up}%)`
    },
  },
  momentum: {
    name: '주가 흐름',
    text: (raw) => `코스피가 최근 6개월 평균보다 ${Math.abs(raw * 100).toFixed(0)}% ${raw < 0 ? '낮아요' : '높아요'}`,
  },
  volatility: {
    name: '시장 안정감',
    text: (_, s) =>
      s < 20 ? '하루하루 크게 출렁이고 있어요'
        : s < 40 ? '평소보다 많이 흔들리고 있어요'
          : s < 60 ? '평소만큼 움직이고 있어요'
            : s < 80 ? '평소보다 차분해요'
              : '아주 잔잔하게 움직이고 있어요',
  },
  risk_appetite: {
    name: '중소형주 분위기',
    text: (raw) => `최근 한 달 코스닥이 코스피보다 ${Math.abs(raw * 100).toFixed(1)}% ${raw < 0 ? '부진했어요' : '더 올랐어요'}`,
  },
  turnover: {
    name: '거래 활발함',
    text: (raw) => `요즘 거래대금이 평소의 ${Math.round(raw * 100)}% 수준이에요`,
  },
}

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
            <small>한국 증시 분위기 한눈에 보기</small>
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
        {tab === 'picks' && <Picks onOpen={setStock} />}
        {tab === 'board' && <Board onOpen={setStock} />}
        {tab === 'backtest' && <Backtest />}
      </main>

      {stock && <StockModal code={stock} onClose={() => setStock(null)} />}

      <footer className="foot">
        시장 상황을 설명하는 참고 정보이며, 특정 종목의 매수·매도를 권유하지 않습니다. 시세 출처: 한국거래소(KRX) 공개 데이터.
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
      <span>{data ? `${data.asof} 장 마감 기준` : ''}</span>
      <button onClick={start} disabled={busy}>{busy ? '불러오는 중…' : '새로고침'}</button>
    </div>
  )
}

function Loading({ state, children }) {
  if (state.loading && !state.data) return <div className="state">불러오는 중…</div>
  if (state.error) return <div className="state err">정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</div>
  return children(state.data)
}

const signed = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`

/* ------------------------------------------------------------ 오늘의 시장 */

function Dashboard() {
  const ov = useApi('/api/overview')
  const [days, setDays] = useState(250)
  const hist = useApi(`/api/history?days=${days}`)
  const an = useApi('/api/analogs')
  const ex = useApi('/api/extras')

  return (
    <Loading state={ov}>
      {(d) => {
        const up = an.data ? an.data.items.filter((x) => x.fwd20 > 0).length : null
        return (
          <div className="grid">
            <section className="card hero">
              <h2>지금 시장 분위기</h2>
              <Gauge score={d.score} />
              <div className="gauge-ends"><span>공포</span><span>탐욕</span></div>
              <div className="score">
                <strong>{d.score.toFixed(0)}</strong>
                <span className="band" style={{ background: bandOf(d.score).color }}>{d.band}</span>
              </div>
              <p className="mood">{MOOD[d.band]}</p>
              <div className="deltas">
                {[['어제', d.change_1d], ['1주 전', d.change_1w], ['한 달 전', d.change_1m]].map(([k, v]) => (
                  <div key={k}><small>{k}보다</small><b className={tone(v)}>{signed(v)}</b></div>
                ))}
              </div>
            </section>

            <section className="card">
              <h2>오늘의 한 줄 요약</h2>
              <ul className="brief">{d.briefing.map((l) => <li key={l}>{l}</li>)}</ul>
            </section>

            <section className="card">
              <h2>오늘 장 마감</h2>
              <div className="mkts">
                {[['코스피', d.kospi], ['코스닥', d.kosdaq]].map(([n, m]) => (
                  <div key={n} className="mkt">
                    <small>{n}</small>
                    <b>{num(m.close, 2)}</b>
                    <span className={tone(m.change_pct)}>{pct(m.change_pct)}</span>
                  </div>
                ))}
              </div>
              <UpDown up={d.breadth.up} flat={d.breadth.flat} down={d.breadth.down} />
              <dl className="facts">
                <dt>오늘 거래대금</dt>
                <dd>{d.amount.today}조원 <small className="muted">(평소 {d.amount.avg20}조원)</small></dd>
                <dt>1년 최고점 대비 코스피</dt>
                <dd className={tone(d.kospi.from_high_pct)}>{pct(d.kospi.from_high_pct, 1)}</dd>
              </dl>
            </section>

            {ex.data && <Extras d={ex.data} />}

            <section className="card wide">
              <h2>왜 이런 분위기일까요?</h2>
              <div className="comps">
                {d.components.map((c) => {
                  const p = PLAIN[c.key]
                  const color = bandOf(c.score).color
                  return (
                    <div key={c.key} className="comp">
                      <div className="comp-head">
                        <b>{p?.name ?? c.name}</b>
                        <span className="pill" style={{ color, borderColor: color }}>{levelOf(c.score)}</span>
                      </div>
                      <div className="bar"><span style={{ width: `${Math.max(c.score, 3)}%`, background: color }} /></div>
                      <p>{p ? p.text(c.raw, c.score) : c.desc}</p>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="card wide">
              <h2>
                분위기 변화
                <span className="seg">
                  {[[60, '3개월'], [250, '1년'], [750, '3년'], [3000, '전체']].map(([v, l]) => (
                    <button key={v} className={days === v ? 'on' : ''} onClick={() => setDays(v)}>{l}</button>
                  ))}
                </span>
              </h2>
              <div className="legend">
                <span><i style={{ background: 'var(--accent)' }} />시장 분위기 점수</span>
                <span><i style={{ background: 'var(--muted)' }} />코스피</span>
              </div>
              <Loading state={hist}>{(h) => <HistoryChart {...h} />}</Loading>
            </section>

            <section className="card wide">
              <h2>지금과 비슷했던 과거에는?</h2>
              {up != null && (
                <p className="lead">
                  비슷한 분위기였던 과거 {an.data.items.length}번 중 <b className="up">{up}번</b>은 한 달 뒤 코스피가 올랐고,{' '}
                  <b className="down">{an.data.items.length - up}번</b>은 내렸어요.{' '}
                  <span className="muted">평소에도 한 달 뒤 오른 비율이 {d.house_view.base_stats.win20.toFixed(0)}%라, 사례가 적은 만큼 참고만 해 주세요.</span>
                </p>
              )}
              <Loading state={an}>
                {(a) => (
                  <div className="analogs">
                    <div>
                      <AnalogChart items={a.items} />
                      <small className="muted">선 하나가 과거의 한 시점이에요. 그날부터 석 달 동안 코스피가 어떻게 움직였는지 보여줘요.</small>
                    </div>
                    <table className="tbl compact">
                      <thead><tr><th>날짜</th><th>한 달 뒤</th><th>석 달 뒤</th></tr></thead>
                      <tbody>
                        {a.items.map((x) => (
                          <tr key={x.date}>
                            <td>{x.date.replaceAll('-', '.')}</td>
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
        )
      }}
    </Loading>
  )
}

/* ------------------------------------------------------------ KRX 참고 정보 (점수와 별개) */

const won = (eok) => {
  const a = Math.abs(eok)
  return a >= 10000 ? `${(a / 10000).toFixed(1)}조원` : `${num(a)}억원`
}
const WHO = { foreign: '외국인', inst: '기관', indiv: '개인' }

function Extras({ d }) {
  if (!d.flows && !d.valuation && !d.sectors && !d.shorting) return null
  return (
    <div className="extras">
      {d.flows && <FlowsCard f={d.flows} />}
      {d.valuation && <ValuationCard v={d.valuation} />}
      {d.sectors && <SectorsCard rows={d.sectors} />}
      {d.shorting && <ShortingCard s={d.shorting} />}
    </div>
  )
}

function FlowsCard({ f }) {
  const [span, setSpan] = useState('today')
  const vals = f[span]
  const keys = Object.keys(WHO)
  const max = Math.max(...keys.map((k) => Math.abs(vals[k]))) || 1
  const buyer = keys.reduce((a, b) => (vals[a] > vals[b] ? a : b))
  const seller = keys.reduce((a, b) => (vals[a] < vals[b] ? a : b))
  const when = span === 'today' ? '오늘' : '최근 한 달 동안'
  return (
    <section className="card x2">
      <h2>
        누가 사고 팔았나
        <span className="seg">
          {[['today', '오늘'], ['month', '한 달']].map(([v, l]) => (
            <button key={v} className={span === v ? 'on' : ''} onClick={() => setSpan(v)}>{l}</button>
          ))}
        </span>
      </h2>
      <p className="lead small">
        {when} 가장 많이 산 쪽은 <b className="up">{WHO[buyer]}({won(vals[buyer])})</b>,
        가장 많이 판 쪽은 <b className="down">{WHO[seller]}({won(vals[seller])})</b>이에요.
      </p>
      <div className="flows">
        {keys.map((k) => (
          <div key={k} className="flow-row">
            <span>{WHO[k]}</span>
            <div className="flow-track">
              <span
                className={vals[k] >= 0 ? 'buy' : 'sell'}
                style={{ width: `${(Math.abs(vals[k]) / max) * 50}%` }}
              />
            </div>
            <b className={tone(vals[k])}>{vals[k] >= 0 ? '+' : '−'}{won(vals[k])}</b>
          </div>
        ))}
      </div>
      <small className="muted">코스피·코스닥 합계, 순매수 금액(산 금액 − 판 금액) · {f.date}</small>
    </section>
  )
}

function ValuationCard({ v }) {
  const cheap = v.pbr_pct < 50
  const rank = cheap ? `하위 ${Math.max(1, v.pbr_pct)}%` : `상위 ${Math.max(1, 100 - v.pbr_pct)}%`
  const color = ['var(--greed-2)', 'var(--greed-1)', 'var(--neutral)', 'var(--fear-1)', 'var(--fear-2)'][Math.min(4, Math.floor(v.pbr_pct / 20))]
  return (
    <section className="card x2">
      <h2>지금 시장, 비싼가요 싼가요?</h2>
      <div className="score left">
        <span className="band" style={{ background: color }}>{v.level}</span>
      </div>
      <p className="lead small">
        코스피 가격을 회사들이 가진 재산과 비교하면, {v.since}년 이후 {rank} 수준이에요.
      </p>
      <MiniLine data={v.pbr_series} unit="배" color={color} />
      <dl className="facts">
        <dt>회사 재산 대비 주가</dt><dd>{v.pbr.toFixed(2)}배</dd>
        <dt>회사 이익 대비 주가</dt><dd>{v.per.toFixed(1)}배</dd>
        <dt>배당수익률</dt><dd>{v.div.toFixed(1)}%</dd>
      </dl>
      <small className="muted">싸다고 곧 오른다는 뜻은 아니에요. 최근 3년 추이 · {v.date}</small>
    </section>
  )
}

function SectorsCard({ rows }) {
  const [span, setSpan] = useState('chg_1d')
  const sorted = [...rows].filter((r) => r[span] != null).sort((a, b) => b[span] - a[span])
  const max = Math.max(...sorted.map((r) => Math.abs(r[span]))) || 1
  const top = sorted[0], bottom = sorted[sorted.length - 1]
  return (
    <section className="card x2">
      <h2>
        어떤 업종이 올랐나
        <span className="seg">
          {[['chg_1d', '오늘'], ['chg_1w', '1주']].map(([v, l]) => (
            <button key={v} className={span === v ? 'on' : ''} onClick={() => setSpan(v)}>{l}</button>
          ))}
        </span>
      </h2>
      {top && (
        <p className="lead small">
          가장 강한 업종은 <b className={tone(top[span])}>{top.name}({pct(top[span], 1)})</b>,
          가장 약한 업종은 <b className={tone(bottom[span])}>{bottom.name}({pct(bottom[span], 1)})</b>이에요.
        </p>
      )}
      <div className="tiles">
        {sorted.map((r) => {
          const v = r[span]
          const a = 0.12 + 0.7 * (Math.abs(v) / max)
          const bg = v === 0 ? 'var(--bg)' : `color-mix(in srgb, ${v > 0 ? 'var(--up)' : 'var(--down)'} ${Math.round(a * 100)}%, transparent)`
          return (
            <div key={r.name} className="tile" style={{ background: bg }}>
              <span>{r.name}</span>
              <b>{pct(v, 1)}</b>
            </div>
          )
        })}
      </div>
      <small className="muted">코스피 업종 지수 기준</small>
    </section>
  )
}

function ShortingCard({ s }) {
  return (
    <section className="card x2">
      <h2>공매도 동향</h2>
      <p className="lead small">
        주가가 내릴 것에 거는 거래(공매도)가 최근 한 달 전체 거래의 <b>{s.recent.toFixed(2)}%</b>였어요.
        지난 1년 평균({s.base.toFixed(2)}%)과 비교하면 <b>{s.level}</b> 수준이에요.
      </p>
      <MiniLine data={s.series} unit="%" baseline={s.base} color="var(--fear-1)" />
      <small className="muted">
        점선: 1년 평균 · KRX는 공매도 거래를 이틀 늦게 공개해요 ({s.date}까지)
        {s.ban_note && ' · 2023년 11월~2025년 3월은 공매도가 금지돼 있던 기간이라 값이 매우 낮아요'}
      </small>
    </section>
  )
}

function UpDown({ up, flat, down }) {
  const total = up + flat + down || 1
  return (
    <div className="updown">
      <div className="updown-bar">
        <span className="u" style={{ flex: up / total }} />
        <span className="f" style={{ flex: flat / total }} />
        <span className="d" style={{ flex: down / total }} />
      </div>
      <div className="updown-txt">
        <span className="up">오른 종목 {num(up)}</span>
        <span className="down">내린 종목 {num(down)}</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------ 과거 검증 */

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
              <h2>분위기 점수, 앞날과 관계가 있었을까요?</h2>
              <p className="note">
                {d.start.slice(0, 4)}년부터 지금까지 매일의 분위기를 다섯 단계로 나누고, 그 뒤 한 달 동안 코스피가 평균 얼마나 움직였는지 정리했어요.
              </p>
              <div className="bt-bars">
                {d.rows.map((r) => {
                  const b = BANDS.find((x) => x.name === r.band)
                  return (
                    <div key={r.band} className="bt-row">
                      <span className="bt-label">{r === base ? '평소 (전체 평균)' : r.band}</span>
                      <div className="bt-track">
                        <span style={{ width: `${(Math.abs(r.avg20) / max) * 100}%`, background: b?.color ?? 'var(--muted)' }} />
                      </div>
                      <b className={tone(r.avg20)}>{pct(r.avg20, 1)}</b>
                    </div>
                  )
                })}
              </div>
              <small className="muted">막대: 한 달 뒤 코스피 평균 등락률</small>
            </section>

            <section className="card wide">
              <h2>기간별로 보기</h2>
              <div className="scroll">
                <table className="tbl">
                  <thead>
                    <tr><th>분위기</th><th>일수</th><th>일주일 뒤</th><th>한 달 뒤</th><th>석 달 뒤</th><th>한 달 뒤 오른 확률</th><th>평소와 차이</th></tr>
                  </thead>
                  <tbody>
                    {[...bands, base].map((r) => (
                      <tr key={r.band} className={r === base ? 'base' : ''}>
                        <td>{r === base ? '평소 (전체 평균)' : r.band}</td>
                        <td>{num(r.days)}일</td>
                        <td className={tone(r.avg5)}>{pct(r.avg5, 1)}</td>
                        <td className={tone(r.avg20)}>{pct(r.avg20, 1)}</td>
                        <td className={tone(r.avg60)}>{pct(r.avg60, 1)}</td>
                        <td>{r.win20.toFixed(0)}%</td>
                        <td>{r === base ? '–' : <span className={`tag ${r.clear ? 'clear' : ''}`}>{r.clear ? '뚜렷함' : '우연 범위'}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note">
                <b>우연 범위</b>: 평소와 차이가 있긴 하지만, 같은 크기의 차이가 우연히도 충분히 생길 수 있다는 뜻이에요.
                {bands.every((r) => !r.clear) && ' 지금까지는 어느 분위기 구간도 평소와 뚜렷하게 다르지 않았어요. 점수는 앞날을 맞히는 도구가 아니라 지금 분위기를 요약하는 도구로 봐 주세요.'}
              </p>
              <p className="note">과거 성과가 앞으로의 결과를 보장하지는 않아요.</p>
            </section>
          </div>
        )
      }}
    </Loading>
  )
}

/* ------------------------------------------------------------ 종목 흐름 */

function Picks({ onOpen }) {
  const p = useApi('/api/picks')
  return (
    <Loading state={p}>
      {(d) => (
        <div className="grid">
          <section className="card wide">
            <h2>종목별 주가 흐름 <small>시가총액 상위 {d.universe}종목 기준</small></h2>
            <div className="counts">
              {Object.keys(SIGNAL_CLASS).map((k) => (
                <div key={k} className={`count ${SIGNAL_CLASS[k]}`}><small>{k}</small><b>{d.counts[k] ?? 0}</b></div>
              ))}
            </div>
            <p className="note">최근 주가가 얼마나 꾸준히, 시장보다 강하게 움직였는지를 다섯 단계로 나눴어요. 지나간 흐름을 보여줄 뿐 앞으로의 주가를 예측하거나 매매를 권하지 않아요.</p>
          </section>
          <PickList title="흐름이 강한 종목" rows={d.buys} onOpen={onOpen} />
          <PickList title="흐름이 약한 종목" rows={d.sells} onOpen={onOpen} />
          {d.overheated.length > 0 && <PickList title="최근 빠르게 오른 종목" rows={d.overheated} onOpen={onOpen} />}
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
                <span className={`sig ${SIGNAL_CLASS[r.signal]}`}>{r.signal}</span>
              </div>
              <div className="pick-meta">
                <span>{num(r.close)}원</span>
                <span>한 달 <em className={tone(r.ret20)}>{pct(r.ret20, 1)}</em></span>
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

/* ------------------------------------------------------------ 시세 */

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
    ['name', '종목'], ['close', '현재가'], ['change_pct', '오늘'], ['amount', '거래대금(억)'],
    ['marcap', '시가총액(조)'], ['signal', '흐름'],
  ]
  const toggle = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : -1 }))

  return (
    <section className="card wide">
      <h2>
        시세
        <span className="seg">
          {[['ALL', '전체'], ['KOSPI', '코스피'], ['KOSDAQ', '코스닥']].map(([v, l]) => (
            <button key={v} className={market === v ? 'on' : ''} onClick={() => setMarket(v)}>{l}</button>
          ))}
        </span>
      </h2>
      <input className="search" placeholder="종목 이름이나 코드로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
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
                    <th>최근 한 달</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.code} onClick={() => onOpen(r.code)}>
                      <td><b>{r.name}</b></td>
                      <td>{num(r.close)}</td>
                      <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                      <td>{num(r.amount)}</td>
                      <td>{num(r.marcap, 2)}</td>
                      <td>{r.signal ? <span className={`sig ${SIGNAL_CLASS[r.signal]}`}>{r.signal}</span> : '–'}</td>
                      <td><Spark data={r.spark} w={70} h={22} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <div className="state">찾는 종목이 없어요.</div>}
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
                {d.name} <small>{d.code}</small>
              </h2>
              <div className="mkt inline">
                <b>{num(d.close)}원</b>
                <span className={tone(d.change_pct)}>{pct(d.change_pct)}</span>
                {d.signal && <span className={`sig ${SIGNAL_CLASS[d.signal.signal]}`}>{d.signal.signal}</span>}
              </div>
              <div className="legend">
                <span><i style={{ background: 'var(--text)' }} />주가</span>
                <span><i style={{ background: 'var(--fear-1)' }} />한 달 평균</span>
                <span><i style={{ background: 'var(--greed-1)' }} />석 달 평균</span>
                <span><i style={{ background: 'var(--accent)' }} />반년 평균</span>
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
                    <dt>최근 한 달</dt><dd className={tone(d.signal.ret20)}>{pct(d.signal.ret20, 1)}</dd>
                    <dt>최근 6개월</dt><dd className={tone(d.signal.mom6)}>{pct(d.signal.mom6, 1)}</dd>
                    <dt>1년 최고가 대비</dt><dd className={tone(d.signal.from_high)}>{pct(d.signal.from_high, 1)}</dd>
                  </dl>
                  <h3>최근 흐름</h3>
                  <ul className="brief">{d.signal.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </>
              ) : (
                <p className="note">이 종목은 흐름을 계산하는 대상(시가총액 상위 종목)에 들어 있지 않아요.</p>
              )}
            </>
          )}
        </Loading>
      </div>
    </div>
  )
}
