import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { AnalogChart, DialCone, HistoryChart, IsoBars, IsoPie, MiniLine, TickGauge } from './charts.jsx'
import { MA_LINES, ProChart, groupDays, groupMinutes } from './prochart.jsx'
import { AccountButton, AuthProvider, Modal, SourceBadge, useAuth } from './auth.jsx'
import { AlertButton, StarButton, WatchAlerts, WatchCard } from './watch.jsx'
import { HeatmapCard, HotRoomsCard, useWide } from './home.jsx'
import { FxPage } from './fxpage.jsx'
import { MyStocksPage } from './mystocks.jsx'
import { WhatIf } from './diagnose.jsx'
import { LegalLinks } from './legal.jsx'
import { RiskCard } from './risk.jsx'
import { FxCard } from './fx.jsx'
import { WEATHER, WeatherIcon } from './weather.jsx'
import { ValidationPanel } from './validation.jsx'
import { AttractValidation } from './attractval.jsx'
import { BoardPage, HotPostsCard, StockDiscuss } from './board.jsx'
import { BANDS, bandOf, num, pct, tone, useApi, useCountUp, useLiveMarket, useLiveStock, useReady } from './lib.js'

const TABS = [
  { key: 'dash', label: '홈' },
  { key: 'my', label: '내 주식' },
  { key: 'board', label: '커뮤니티' },
  { key: 'stocks', label: '종목' },
  { key: 'fx', label: '환율' },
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
  // 새 지수(CNN 구조 참고)의 지표
  strength: {
    name: '신고가 종목',
    text: (raw) => raw >= 0
      ? `1년 중 가장 비싸진 종목이 가장 싸진 종목보다 많아요 (전체의 ${(raw * 100).toFixed(1)}%p 차이)`
      : `1년 중 가장 싸진 종목이 가장 비싸진 종목보다 많아요 (전체의 ${Math.abs(raw * 100).toFixed(1)}%p 차이)`,
  },
  breadth_amt: {
    name: '돈이 몰린 쪽',
    text: (raw) => `최근 열흘 거래대금의 ${Math.round(raw * 100)}%가 오른 종목에 몰렸어요`,
  },
  vol_ratio: {
    name: '시장 안정감',
    text: (raw) => raw >= 1
      ? `요즘 출렁임이 최근 두 달 평균보다 ${Math.round((raw - 1) * 100)}% 커졌어요`
      : `요즘 출렁임이 최근 두 달 평균보다 ${Math.round((1 - raw) * 100)}% 작아졌어요`,
  },
  credit: {
    name: '회사 돈 빌리기',
    text: (raw) => `신용이 낮은 회사는 높은 회사보다 이자를 ${raw.toFixed(2)}%p 더 내요. 벌어질수록 불안하다는 뜻이에요`,
  },
  safe_haven: {
    name: '주식 vs 채권',
    text: (raw) => raw >= 0
      ? `최근 한 달 주식이 국채보다 ${(raw * 100).toFixed(1)}% 더 벌었어요`
      : `최근 한 달 국채가 주식보다 ${Math.abs(raw * 100).toFixed(1)}% 더 벌었어요 (안전한 곳으로 돈이 이동)`,
  },
  fx: {
    name: '원화 가치',
    text: (raw) => raw >= 0
      ? `한 달 새 달러가 ${(raw * 100).toFixed(1)}% 비싸졌어요 (원화 약세, 외국인에게 불리)`
      : `한 달 새 달러가 ${Math.abs(raw * 100).toFixed(1)}% 싸졌어요 (원화 강세, 외국인에게 유리)`,
  },
}

// 주소: #dash · #board · #board/12 · #stocks/005930 · #backtest — 종목·글마다 주소가 있어 링크로 나누고 뒤로가기가 된다
const parseHash = () => {
  const [t, c, side] = decodeURIComponent(location.hash.slice(1)).split('/')
  return {
    tab: TABS.some((x) => x.key === t) ? t : 'dash',
    side: ['chat', 'news'].includes(side) ? side : null,
    fx: t === 'fx' && /^(USD|JPY|EUR|CNY)$/.test(c ?? '') ? c : null, // #fx/USD → 달러 환율 화면 // #stocks/005930/chat → 그 종목 채팅 탭으로
    code: /^[0-9A-Z]{6}$/.test(c ?? '') ? c : null,
    id: t === 'board' && /^\d+$/.test(c ?? '') ? Number(c) : null,
  }
}

export default function App() {
  const [route, setRoute] = useState(() => ({ ...parseHash(), last: parseHash().code }))
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const on = () => setRoute((r) => { const p = parseHash(); return { ...p, last: p.code ?? r.last } })
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])

  // replace: 목록이 첫 종목을 자동으로 고를 때처럼 뒤로가기 기록을 남기지 않을 때
  const go = useCallback((tab, code = null, replace = false) => {
    const h = `#${tab}${code ? `/${code}` : ''}`
    if (location.hash === h) return
    if (replace) {
      history.replaceState(null, '', h)
      setRoute((r) => ({ tab, code, last: code ?? r.last }))
    } else location.hash = h
  }, [])
  const openStock = useCallback((c) => go('stocks', c), [go])
  const setStock = useCallback((c, replace) => go('stocks', c, replace), [go])
  const openPost = useCallback((id) => go('board', id), [go])
  const openRoom = useCallback((c) => { location.hash = `#stocks/${c}/chat` }, [])
  const tab = route.tab
  const code = tab === 'stocks' ? route.code ?? route.last : null

  return (
    <AuthProvider>
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true"><WeatherIcon kind="sun" size={20} /></span>
          <div>
            <b className="wordmark">Ticker<span>Sky</span><em>주식날씨</em></b>
            <small>오늘 증시, 맑음일까 흐림일까?</small>
          </div>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.key} className={tab === t.key ? 'on' : ''}
              onClick={() => go(t.key, t.key === 'stocks' ? route.last : null)}>{t.label}</button>
          ))}
        </nav>
        <GlobalSearch onPick={openStock} />
        <Refresh onDone={() => setReload((n) => n + 1)} />
        <AccountButton />
      </header>
      <IndexStrip key={`s${reload}`} onHome={() => go('dash')} />

      <main key={reload}>
        {tab === 'dash' && <Dashboard onStock={openStock} onPost={openPost} onRoom={openRoom} />}
        {tab === 'board' && <BoardLayout id={route.id} onOpen={openPost} onStock={openStock} />}
        {tab === 'stocks' && <Stocks key={route.side ? `${code}-${route.side}` : 'stocks'} code={code} setCode={setStock} initialSide={route.side} />}
        {tab === 'my' && <MyStocksPage onStock={openStock} />}
        {tab === 'fx' && <FxPage code={route.fx} setCode={(k) => go('fx', k)} />}
        {tab === 'backtest' && <Backtest />}
      </main>

      <WatchAlerts onStock={openStock} />

      <footer className="foot">
        시장 상황과 공개된 계산 규칙에 따른 참고 정보이며, 특정 종목의 매수·매도를 권유하지 않습니다.
        투자 판단과 결과의 책임은 투자자 본인에게 있습니다. 채팅과 커뮤니티 글은 작성자 개인 의견이며 확인되지 않은 정보일 수 있습니다.
        AI 브리핑·코멘트·뉴스 긍정/부정은 AI(Google Gemini)가 이 사이트의 숫자와 뉴스 제목만으로 만든 참고 문장이며 틀릴 수 있습니다.
        시세 출처: 한국거래소(KRX) · 실시간 시세·뉴스·공시: 네이버 금융 또는 한국투자증권 · 환율: 하나은행 고시(네이버 금융), Yahoo Finance.
        <span className="foot-legal"><LegalLinks /></span>
      </footer>
    </div>
    </AuthProvider>
  )
}

/** 헤더 아래 지수 띠 */
function IndexStrip({ onHome }) {
  const { data: ov } = useApi('/api/overview')
  // 환율 화면과 같은 하나은행 고시 값(30초마다). 못 받으면 Yahoo 일별 값
  const fxLive = usePolling('/api/fx-live', 30000).data
  const fx = usePolling('/api/fx', 120000).data
  const usd = fxLive?.items?.find((x) => x.key === 'USD') ?? fx?.items.find((x) => x.key === 'USD')
  const live = useLiveMarket()
  const d = live ?? ov
  if (!d) return <div className="strip" />
  const item = (name, m) => (
    <span className="strip-item">
      <small>{name}</small>
      <b>{num(m.close, 2)}</b>
      <em className={tone(m.change_pct)}>{arrow(m.change_pct)} {pct(m.change_pct)}</em>
    </span>
  )
  return (
    <div className="strip">
      {item('코스피', d.kospi)}
      {item('코스닥', d.kosdaq)}
      {usd && (
        <a className="strip-item link" href="#fx/USD" title="1달러에 몇 원인지 · 누르면 환율 화면">
          <small>달러 환율</small>
          <b>{num(usd.price, 2)}</b>
          <em className={tone(usd.change_pct)}>{arrow(usd.change_pct)} {pct(usd.change_pct)}</em>
        </a>
      )}
      <button className="strip-item link" onClick={onHome}>
        <small>시장 분위기</small>
        <b>{d.score.toFixed(0)}</b>
        <em className="band sm wx" style={{ background: bandOf(d.score).color }}><WeatherIcon band={d.band} size={13} />{WEATHER[d.band]?.name} · {d.band}</em>
      </button>
      {live && (
        <small className={`live strip-live ${live.open ? 'on' : ''}`}>
          <i />{stamp(live)}
        </small>
      )}
    </div>
  )
}

const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '')

// 시각 표기는 화면 전체에서 두 가지로만: 장중 '실시간 15:08' · 장 끝난 뒤 '11.17 마감'
const mmdd = (iso) => `${iso.slice(5, 7)}.${iso.slice(8, 10)}`
const stamp = (live) => (live ? (live.open ? `실시간 ${live.time.slice(0, 5)}` : `${mmdd(live.date)} 마감`) : '')

/** 헤더 공통 검색: 어느 화면에서나 종목 이름·코드로 바로 들어간다 */
function GlobalSearch({ onPick }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState({ q: '', rows: [] })
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState(0)
  const box = useRef(null)
  const query = q.trim()
  useEffect(() => {
    if (!query) return
    let alive = true
    const t = setTimeout(() => {
      fetch(`/api/board?q=${encodeURIComponent(query)}&sort=marcap&limit=8`).then((r) => r.json())
        .then((d) => { if (alive) { setRes({ q: query, rows: d.rows ?? [] }); setSel(0) } }).catch(() => {})
    }, 180)
    return () => { alive = false; clearTimeout(t) }
  }, [query])
  useEffect(() => {
    const out = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    addEventListener('pointerdown', out)
    return () => removeEventListener('pointerdown', out)
  }, [])
  const rows = query && res.q === query ? res.rows : []
  const pick = (r) => { onPick(r.code); setQ(''); setOpen(false) }
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && rows[sel]) pick(rows[sel])
    else if (e.key === 'Escape') { setOpen(false); e.target.blur() }
  }
  return (
    <div className="gsearch" ref={box}>
      <input type="search" placeholder="종목 이름·코드 검색" value={q} aria-label="종목 검색"
        onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={key} />
      {open && query && (
        <ul className="gsearch-list" role="listbox">
          {rows.map((r, i) => (
            <li key={r.code} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''}
              onPointerDown={(e) => { e.preventDefault(); pick(r) }} onMouseEnter={() => setSel(i)}>
              <b>{r.name}</b>
              <small className="muted">{r.code} · {r.market === 'KOSPI' ? '코스피' : '코스닥'}</small>
              <span className="gs-price">{num(r.close)}</span>
              <span className={tone(r.change_pct)}>{pct(r.change_pct)}</span>
            </li>
          ))}
          {res.q === query && !rows.length && <li className="muted empty">찾는 종목이 없어요</li>}
        </ul>
      )}
    </div>
  )
}

function Refresh({ onDone }) {
  const auth = useAuth()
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
      <span title="투자매력도·일봉·과거 검증은 이 날짜 마감 자료로 계산해요">{data ? `분석 자료 ${mmdd(data.asof)} 마감` : ''}</span>
      {auth.user?.is_admin && <button onClick={start} disabled={busy}>{busy ? '불러오는 중…' : '새로고침'}</button>}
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

/** 커뮤니티 탭: 넓은 화면에서는 홈처럼 오른쪽에 지금 뜨는 채팅방·관심종목 사이드바 */
function BoardLayout({ id, onOpen, onStock }) {
  const wide = useWide()
  if (!wide) return <BoardPage id={id} onOpen={onOpen} onStock={onStock} />
  return (
    <div className="home board-home">
      <div><BoardPage id={id} onOpen={onOpen} onStock={onStock} /></div>
      <aside className="home-side">
        <HotRoomsCard onRoom={(c) => { location.hash = `#stocks/${c}/chat` }} />
        <WatchCard onStock={onStock} />
      </aside>
    </div>
  )
}

function Dashboard({ onStock, onPost, onRoom }) {
  const wide = useWide() // 1400px 이상: 가운데 시장 정보 + 오른쪽 고정 사이드바
  const ov = usePolling('/api/overview', 60000)
  const live = useLiveMarket(10000)
  const [days, setDays] = useState(250)
  const hist = useApi(`/api/history?days=${days}`)
  const an = useApi('/api/analogs')
  const ex = usePolling('/api/extras', 60000) // 업종 등락이 장중에 바뀐다
  const fx = usePolling('/api/fx', 120000)

  return (
    <Loading state={ov}>
      {(daily) => {
        // 실시간 점수가 있으면 점수·변화·구성 지표를 실시간 값으로 바꾼다 (요약 문장·과거 비교는 전날 마감 기준)
        const d = live ? {
          ...daily, score: live.score, band: live.band,
          change_1d: live.change_1d, change_1w: live.change_1w, change_1m: live.change_1m,
          components: daily.components.map((c) => ({ ...c, score: live.components[c.key], raw: live.raw[c.key] })),
        } : daily
        const up = an.data ? an.data.items.filter((x) => x.fwd20 > 0).length : null
        const sideCards = (
          <>
            <HotPostsCard onOpen={onPost} onMore={() => onPost(null)} />
            <WatchCard onStock={onStock} />
            <HotRoomsCard onRoom={onRoom} />
          </>
        )
        return (
          <div className={wide ? 'home' : ''}>
          <div className="grid">
            <section className="fcard fhero">
              <span className="fcard-head">
                <b>지금 시장 분위기</b>
                <small>{live ? stamp(live) : `${mmdd(d.asof)} 마감`}</small>
              </span>
              <span className="fcard-body">
                <i className="br tl" /><i className="br tr" /><i className="br bl" /><i className="br brr" />
                <TickGauge score={d.score} />
              </span>
              <div className="score">
                <strong><CountNum value={d.score} /></strong>
                <span className="band" style={{ background: bandOf(d.score).color }}>{d.band}</span>
              </div>
              <p className="weather-line"><WeatherIcon band={d.band} size={22} /> 오늘의 증시 날씨: <b>{WEATHER[d.band]?.name}</b></p>
              <p className="mood">{MOOD[d.band]}</p>
              {live?.provisional && <p className="note center">장중 점수는 바뀔 수 있어요. 장이 끝나면 확정돼요.</p>}
              <div className="deltas">
                {[['어제', d.change_1d], ['1주 전', d.change_1w], ['한 달 전', d.change_1m]].map(([k, v]) => (
                  <div key={k}><small>{k}보다</small><b className={tone(v)}>{signed(v)}</b></div>
                ))}
              </div>
            </section>

            {wide && <MarketCard d={d} live={live} onStock={onStock} />}

            <TopNews briefing={d.briefing} onStock={onStock} />

            {!wide && <HotPostsCard onOpen={onPost} onMore={() => onPost(null)} />}

            {!wide && <MarketCard d={d} live={live} onStock={onStock} />}

            <HeatmapCard onStock={onStock} />

            <FxCard fx={fx.data} onOpen={(k) => { location.hash = `#fx/${k}` }} />

            <RiskCard onMy={() => { location.hash = '#my' }} />

            {!wide && <WatchCard onStock={onStock} />}
            {!wide && <HotRoomsCard onRoom={onRoom} />}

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

            {ex.data && <Extras d={ex.data} live={live} onStock={onStock} />}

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
          {wide && <aside className="home-side">{sideCards}</aside>}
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

/** 많이 본 뉴스 순위 (네이버 증권 조회수 순) + 오늘의 한 줄 요약 */
const SENT = { 2: ['매우 긍정', 'up'], 1: ['긍정', 'up'], '-1': ['부정', 'down'], '-2': ['매우 부정', 'down'] }

function TopNews({ briefing, onStock }) {
  const aiOn = useApi('/api/ai/status').data?.enabled
  const [pick, setPick] = useState(null)
  const view = pick ?? (aiOn ? 'ai' : 'rank') // AI 키가 있으면 AI 브리핑을 먼저
  const news = usePolling('/api/news/rank?size=15', 120000)
  const title = { ai: 'AI 시장 브리핑', rank: '지금 많이 본 뉴스', brief: '오늘의 한 줄 요약' }[view]
  const tabs = [...(aiOn ? [['ai', 'AI 브리핑']] : []), ['rank', '많이 본 뉴스'], ['brief', '한 줄 요약']]
  return (
    <section className="card top-news">
      <h2>
        {title}
        {view === 'rank' && news.data && <small>{news.data.updated} 기준 · 조회수 순</small>}
        <span className="seg">
          {tabs.map(([v, l]) => <button key={v} className={view === v ? 'on' : ''} onClick={() => setPick(v)}>{l}</button>)}
        </span>
      </h2>
      {view === 'ai' ? <AiBrief /> : view === 'brief'
        ? <ul className="brief">{briefing.map((l) => <li key={l}>{l}</li>)}</ul>
        : (
          <Loading state={news}>
            {(d) => (
              <ol className="rank-news scroll">
                {d.items.map((it) => (
                  <li key={it.url}>
                    <span className={`rk ${it.rank <= 3 ? 'hot' : ''}`}>{it.rank}</span>
                    <div>
                      <a href={it.url} target="_blank" rel="noopener noreferrer">{it.title}</a>
                      <div className="news-meta">
                        {it.related.map((r) => (
                          <button key={r.code} className="co-chip" onClick={() => onStock(r.code)} title="종목 화면으로">
                            {r.name} <em className={tone(r.change_pct)}>{pct(r.change_pct, 1)}</em>
                          </button>
                        ))}
                        {SENT[it.sentiment] && <span className={`ai-tag ${SENT[it.sentiment][1]}`} title="AI가 제목으로 매긴 시장 심리 방향">AI {SENT[it.sentiment][0]}</span>}
                        <span>{it.office}</span><time>{ago(it.time)}</time>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Loading>
        )}
    </section>
  )
}

const AI_NAME = { gemini: 'Google Gemini', openrouter: 'OpenRouter 무료 모델', anthropic: 'Claude' }

/** AI 시장 브리핑: 문장마다 근거 숫자를 칩으로. 근거 없는 문장·사고팔라는 표현은 서버에서 버린다 */
function AiBrief() {
  const b = usePolling('/api/ai/briefing', 600000)
  const [open, setOpen] = useState(null)
  return (
    <Loading state={b}>
      {(d) => (
        <div className="ai-brief">
          <ol>
            {d.sentences.map((s, i) => (
              <li key={s.text}>
                <p>{s.text}</p>
                <div className="ai-src">
                  {s.sources.map((f) => (
                    <button key={f.id} className={open === `${i}${f.id}` ? 'on' : ''} onClick={() => setOpen(open === `${i}${f.id}` ? null : `${i}${f.id}`)}>
                      {f.label}
                    </button>
                  ))}
                </div>
                {s.sources.map((f) => open === `${i}${f.id}` && <p key={f.id} className="ai-fact">{f.label}: <b>{f.value}</b></p>)}
              </li>
            ))}
          </ol>
          <p className="note">{d.at} · AI({AI_NAME[d.provider] ?? 'AI'})가 이 사이트의 숫자만 근거로 쓴 해설이에요. 칩을 누르면 근거 숫자가 보여요. 사고팔라는 권유가 아니에요.</p>
        </div>
      )}
    </Loading>
  )
}

function Extras({ d, live, onStock }) {
  if (!d.flows && !d.valuation && !d.sectors && !d.shorting) return null
  return (
    <div className="extras">
      {d.flows && <FlowsCard f={d.flows} />}
      {d.valuation && <ValuationCard v={d.valuation} />}
      {d.sectors && <SectorsCard s={d.sectors} live={live} onStock={onStock} />}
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

function SectorsCard({ s, live, onStock }) {
  const [span, setSpan] = useState('chg_1d')
  const [open, setOpen] = useState(null) // 누른 업종 이름
  const rows = s.rows
  const sorted = [...rows].filter((r) => r[span] != null).sort((a, b) => b[span] - a[span])
  const max = Math.max(...sorted.map((r) => Math.abs(r[span]))) || 1
  const top = sorted[0], bottom = sorted[sorted.length - 1]
  const when = span === 'chg_1d' && s.live ? `${stamp(live) || '실시간'} · 구성 종목으로 낸 추정치` : `${mmdd(s.asof)} 마감 · 코스피 업종 지수`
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
          return r.has_members ? (
            <button key={r.name} className="tile clickable" style={{ background: bg }} onClick={() => setOpen(r.name)}
              title={`${r.name} 종목 보기`}>
              <span>{r.name}</span>
              <b>{pct(v, 1)}</b>
            </button>
          ) : (
            <div key={r.name} className="tile" style={{ background: bg }}>
              <span>{r.name}</span>
              <b>{pct(v, 1)}</b>
            </div>
          )
        })}
      </div>
      <small className="muted">{when}{rows.some((r) => r.has_members) && ' · 업종을 누르면 종목을 볼 수 있어요'}</small>
      {open && <SectorModal name={open} when={stamp(live)} names={sorted.filter((r) => r.has_members).map((r) => r.name)}
        onClose={() => setOpen(null)} onStock={(c) => { setOpen(null); onStock(c) }} />}
    </section>
  )
}

const SECTOR_SORT = [['marcap', '시가총액'], ['up', '많이 오른'], ['down', '많이 내린'], ['amount', '거래대금']]

/** 업종 구성 종목 (지금 시세). 위쪽에서 다른 업종으로 바로 바꿀 수 있다 */
function SectorModal({ name: n0, names, when, onClose, onStock }) {
  const [name, setName] = useState(n0)
  const [sort, setSort] = useState('marcap')
  const res = useApi(`/api/sectors/${encodeURIComponent(name)}`)
  const d = res.data
  const rows = d ? [...d.rows].sort((a, b) => ({
    marcap: b.marcap - a.marcap, amount: b.amount - a.amount,
    up: b.change_pct - a.change_pct, down: a.change_pct - b.change_pct,
  })[sort]) : []
  return (
    <Modal title="업종별 종목" onClose={onClose} wide>
      <div className="movers-bar">
        <select value={name} onChange={(e) => setName(e.target.value)} aria-label="업종">
          {names.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        {d?.live && when && <span className={`live ${when.startsWith('실시간') ? 'on' : ''}`}><i />{when}</span>}
        <span className="seg">
          {SECTOR_SORT.map(([k, l]) => (
            <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{l}</button>
          ))}
        </span>
      </div>
      {d && (
        <p className="note">
          {d.rows.length}종목 중 <b className="up">{d.up}개 오름</b> · {d.flat}개 보합 · <b className="down">{d.down}개 내림</b>
        </p>
      )}
      <Loading state={res}>
        {() => (
          <div className="movers-list scroll">
            <table className="tbl list">
              <thead><tr><th>#</th><th>종목명</th><th>현재가</th><th>등락률</th><th>시가총액</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.code} onClick={() => onStock(r.code)} title="종목 화면으로">
                    <td className="muted">{i + 1}</td>
                    <td><b>{r.name}</b></td>
                    <td>{num(r.close)}</td>
                    <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                    <td>{eokFmt(r.marcap)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="state">해당하는 종목이 없어요.</div>}
          </div>
        )}
      </Loading>
      <p className="note">코스피 업종 지수에 들어 있는 종목이에요(우선주 제외). 종목을 누르면 차트로 가요.</p>
    </Modal>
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

/* ------------------------------------------------------------ 오늘 장 마감 카드 (사용량 카드 방식) */

const MKT_NAME = { ALL: '전체', KOSPI: '코스피', KOSDAQ: '코스닥' }

/** 숫자를 카운트업으로 보여준다 */
function CountNum({ value, digits = 0 }) {
  const v = useCountUp(value)
  return <>{num(digits ? Number(v.toFixed(digits)) : Math.round(v), digits)}</>
}

/** 비율 막대: 구간마다 색, 마우스를 올리면 툴팁. 처음엔 0에서 자라난다 */
function StackBar({ parts, total, hover, setHover, unit = '' }) {
  const ready = useReady()
  return (
    <div className="stackbar" onMouseLeave={() => setHover(null)}>
      {parts.map((p) => {
        const w = total ? (p.value / total) * 100 : 0
        return (
          <span
            key={p.key}
            className={`seg-part ${hover && hover !== p.key ? 'dim' : ''}`}
            style={{ width: `${ready ? w : 0}%`, background: p.color }}
            onMouseEnter={() => setHover(p.key)}
          >
            {hover === p.key && (
              <span className="tip">
                <i style={{ background: p.color }} />{p.label}
                <b>{num(p.value)}{unit} · {Math.round(w)}%</b>
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

/** 일별 막대: 높이 = 값(0~100), 마우스를 올리면 그날 값. 처음엔 아래에서 자라난다 */
function DayBars({ dates, values, format }) {
  const ready = useReady()
  const [hover, setHover] = useState(null)
  const max = 100
  return (
    <div className="daybars" onMouseLeave={() => setHover(null)}>
      {values.map((v, i) => (
        <span
          key={dates[i]}
          className={`daybar ${hover === i ? 'on' : ''} ${i === values.length - 1 ? 'today' : ''}`}
          style={{ height: `${ready ? Math.max(4, (v / max) * 100) : 0}%`, transitionDelay: `${i * 12}ms` }}
          onMouseEnter={() => setHover(i)}
        >
          {hover === i && <span className="tip up-tip">{format(dates[i], v)}</span>}
        </span>
      ))}
    </div>
  )
}

function MarketCard({ d, live, onStock }) {
  const [mkt, setMkt] = useState('ALL')
  const [hover, setHover] = useState(null)
  const [movers, setMovers] = useState(null) // 누른 구분: up · flat · down
  // 누르자마자 보이도록 오늘 목록을 미리 받아 둔다
  useEffect(() => { loadMovers(`/api/movers?date=&market=${mkt}`).catch(() => {}) }, [mkt])
  const hist = useApi('/api/history?days=30')
  const ready = useReady()
  const b = d.breadth_by?.[mkt] ?? d.breadth
  const total = b.up + b.flat + b.down
  const upPct = total ? (b.up / total) * 100 : 0
  const upPctN = useCountUp(upPct)
  const parts = [
    { key: 'up', label: '오른 종목', value: b.up, color: 'var(--up)' },
    { key: 'flat', label: '보합', value: b.flat, color: 'var(--neutral)' },
    { key: 'down', label: '내린 종목', value: b.down, color: 'var(--down)' },
  ]
  const flows = mkt === 'ALL'
    ? d.flows && ['indiv', 'foreign', 'inst'].reduce((o, k) => ({ ...o, [k]: d.flows.reduce((s, f) => s + f[k], 0) }), {})
    : d.flows?.find((f) => f.market === mkt)
  const mini = [
    { label: '거래대금', main: `${d.amount.today}조`, sub: `/ 평소 ${d.amount.avg20}조`, fill: Math.min(100, (d.amount.today / (d.amount.avg20 * 1.5)) * 100) },
    { label: '코스피 1년 최고점 대비', main: pct(d.kospi.from_high_pct, 1), sub: '', fill: 100 + d.kospi.from_high_pct },
    { label: '코스닥 1년 최고점 대비', main: pct(d.kosdaq.from_high_pct, 1), sub: '', fill: 100 + d.kosdaq.from_high_pct },
  ]
  const avg = hist.data ? hist.data.score.reduce((a, x) => a + x, 0) / hist.data.score.length : null
  return (
    <section className="shell">
      <div className="shell-card">
        <div className="usage-head">
          <div>
            <b>{d.breadth_src === 'saved' ? '지난 장 마감' : live?.open ? '오늘 장 흐름' : '오늘 장 마감'}</b>
            <small>
              {d.breadth_src === 'saved' ? `${d.breadth_time} (실시간 목록을 못 받아 저장본)` : stamp(live) || d.breadth_time}
              {' '}· 코스피·코스닥 {num(b.up + b.flat + b.down)}종목
            </small>
          </div>
          <div className="seg">
            {Object.entries(MKT_NAME).map(([k, l]) => (
              <button key={k} className={mkt === k ? 'on' : ''} onClick={() => setMkt(k)}>{l}</button>
            ))}
          </div>
        </div>

        <div className="usage-big">
          <strong><CountNum value={b.up} /></strong>
          <span>/ {num(total)}종목 상승</span>
          <em>{Math.round(upPctN)}%</em>
        </div>
        <StackBar parts={parts} total={total} hover={hover} setHover={setHover} unit="종목" />

        <ul className="legend-rows" onMouseLeave={() => setHover(null)}>
          {parts.map((p) => (
            <li key={p.key} className={`clickable ${hover && hover !== p.key ? 'dim' : ''}`} onMouseEnter={() => setHover(p.key)}
              onClick={() => setMovers(p.key)} role="button" tabIndex={0} title={`${p.label} 목록 보기`}
              onKeyDown={(e) => e.key === 'Enter' && setMovers(p.key)}>
              <i style={{ background: p.color }} />
              <span>{p.label}</span>
              <b><CountNum value={p.value} /></b>
              <em>{total ? Math.round((p.value / total) * 100) : 0}%</em>
            </li>
          ))}
        </ul>
        {movers && <MoversModal group={movers} market={mkt} onClose={() => setMovers(null)}
          onStock={(c) => { setMovers(null); onStock(c) }} />}

        <div className="perday-head">
          <span>최근 30일 시장 분위기</span>
          {avg != null && <span>평균 <b>{Math.round(avg)}</b>점</span>}
        </div>
        {hist.data && (
          <DayBars
            dates={hist.data.dates}
            values={hist.data.score}
            format={(dt, v) => <>{dt.slice(5).replace('-', '.')} · <b>{Math.round(v)}점</b> {bandOf(v).name}</>}
          />
        )}

        <div className="mini3">
          {mini.map((m) => (
            <div key={m.label}>
              <small>{m.label}</small>
              <p><b>{m.main}</b> <span>{m.sub}</span></p>
              <div className="minibar"><span style={{ width: `${ready ? Math.max(0, Math.min(100, m.fill)) : 0}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
      <footer className="shell-foot">
        {flows ? (
          <span className="foot-flows">
            {[['개인', flows.indiv], ['외국인', flows.foreign], ['기관', flows.inst]].map(([k, v]) => (
              <span key={k}>{k} <b className={tone(v)}>{v > 0 ? '+' : ''}{num(v)}</b></span>
            ))}
            <small>억원{d.flows_date ? ` · ${mmdd(d.flows_date)} 마감` : ''}</small>
          </span>
        ) : <span className="muted">투자자별 매매 정보 없음</span>}
        <span className="muted">{MKT_NAME[mkt]} 기준</span>
      </footer>
    </section>
  )
}

const GROUP_NAME = { up: '오른 종목', flat: '보합', down: '내린 종목' }

// 등락 목록 보관: 지난 날짜는 바뀌지 않으니 계속, 오늘(실시간)은 30초만
const moversData = new Map()
const moversWait = new Map()
function loadMovers(url) {
  const hit = moversData.get(url)
  if (hit && (!hit.data.live || Date.now() - hit.at < 30000)) return Promise.resolve(hit.data)
  if (!moversWait.has(url)) {
    moversWait.set(url, fetch(url)
      .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(new Error(e.detail || r.status)))))
      .then((data) => { moversData.set(url, { data, at: Date.now() }); return data })
      .finally(() => moversWait.delete(url)))
  }
  return moversWait.get(url)
}

/** 보관된 값이 있으면 바로, 없으면 받는 동안 이전 날짜 목록을 흐리게 보여준다 */
function useMovers(url) {
  const [res, setRes] = useState({ url: null, data: null, error: null })
  useEffect(() => {
    let alive = true
    loadMovers(url).then((data) => alive && setRes({ url, data, error: null }))
      .catch((error) => alive && setRes((r) => ({ ...r, url, error })))
    return () => { alive = false }
  }, [url])
  const cached = moversData.get(url)?.data
  const data = cached ?? res.data
  const error = res.url === url ? res.error : null
  return { data: error ? null : data, error, loading: !data && !error, stale: !cached && res.url !== url }
}

/** 날짜별 오른·보합·내린 종목 목록 */
function MoversModal({ group: g0, market: m0, onClose, onStock }) {
  const [group, setGroup] = useState(g0)
  const [market, setMarket] = useState(m0)
  const [date, setDate] = useState('')
  const [shown, setShown] = useState(100)
  const res = useMovers(`/api/movers?date=${date}&market=${market}`)
  const d = res.data
  // 전날 목록도 미리 받아 ‹ 를 눌렀을 때 바로 보이게 한다
  const prevDay = d ? d.dates[d.dates.indexOf(d.date) - 1] : null
  useEffect(() => { if (prevDay) loadMovers(`/api/movers?date=${prevDay}&market=${market}`).catch(() => {}) }, [prevDay, market])
  const dates = d ? [...d.dates].reverse() : []
  const idx = d ? dates.indexOf(d.date) : -1
  const go = (dt) => { setDate(dt); setShown(100) }
  const rows = d?.rows[group] ?? []
  return (
    <Modal title="오른 종목 · 내린 종목" onClose={onClose} wide>
      <div className="movers-bar">
        <button className="btn sm-nav" disabled={!d || idx >= dates.length - 1} onClick={() => go(dates[idx + 1])} aria-label="전날">‹</button>
        <select value={d?.date ?? ''} onChange={(e) => go(e.target.value)} aria-label="날짜">
          {dates.map((dt) => <option key={dt} value={dt}>{dt.replace(/-/g, '.')}</option>)}
        </select>
        <button className="btn sm-nav" disabled={!d || idx <= 0} onClick={() => go(dates[idx - 1])} aria-label="다음 날">›</button>
        {d?.live && <span className="live on"><i />오늘 · 실시간</span>}
        <span className="seg">
          {Object.entries(MKT_NAME).map(([k, l]) => (
            <button key={k} className={market === k ? 'on' : ''} onClick={() => { setMarket(k); setShown(100) }}>{l}</button>
          ))}
        </span>
      </div>
      <div className="movers-tabs">
        {['up', 'flat', 'down'].map((k) => (
          <button key={k} className={`${k} ${group === k ? 'on' : ''}`} onClick={() => { setGroup(k); setShown(100) }}>
            {GROUP_NAME[k]} <b>{d ? num(d.counts[k]) : '–'}</b>
          </button>
        ))}
      </div>
      <Loading state={res}>
        {() => (
          <div className={`movers-list scroll ${res.stale ? 'stale' : ''}`}>
            <table className="tbl list">
              <thead><tr><th>#</th><th>종목명</th><th>종가</th><th>등락률</th><th>거래대금</th></tr></thead>
              <tbody>
                {rows.slice(0, shown).map((r, i) => (
                  <tr key={r.code} onClick={() => onStock(r.code)} title="종목 화면으로">
                    <td className="muted">{i + 1}</td>
                    <td><b>{r.name}</b><small className="mtag">{r.market === 'KOSPI' ? '코스피' : '코스닥'}</small></td>
                    <td>{num(r.close)}</td>
                    <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                    <td>{eokFmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="state">해당하는 종목이 없어요.</div>}
            {rows.length > shown && (
              <button className="btn more" onClick={() => setShown(shown + 100)}>더 보기 ({num(rows.length - shown)}개 남음)</button>
            )}
          </div>
        )}
      </Loading>
      <p className="note">오늘은 실시간 목록, 지난 날짜는 한국거래소(KRX) 기록이에요. 우선주와 스팩은 빼고 셌어요.</p>
    </Modal>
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
            <ValidationPanel />
            <AttractValidation />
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

/* ------------------------------------------------------------ 종목 (목록 + 상세) */

const SORTS = [
  ['watch', '★ 관심종목'], ['score', '투자매력도순'], ['amount', '거래대금 상위'], ['marcap', '시가총액'],
  ['up', '상승'], ['down', '하락'], ['volume', '거래량 상위'], ['dividend', '배당 빠른 순'],
]

// 억 단위 숫자 → "816조 6,905억"
const eokFmt = (eok) => {
  if (eok == null) return '–'
  const jo = Math.floor(eok / 10000), rest = Math.round(eok % 10000)
  return jo ? `${num(jo)}조${rest ? ` ${num(rest)}억` : ''}` : `${num(rest)}억`
}
const signedWon = (v) => (v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(v)}`)
const GRADE_COLOR = {
  'A+': 'var(--greed-2)', A: 'var(--greed-2)', 'B+': 'var(--greed-1)', B: 'var(--greed-1)',
  'C+': 'var(--neutral)', C: 'var(--neutral)', 'C-': 'var(--fear-1)', D: 'var(--fear-2)',
}

function Grade({ g, size = '' }) {
  if (!g) return null
  return <span className={`grade ${size}`} style={{ background: GRADE_COLOR[g] }}>{g}</span>
}

function Change({ change, pctv }) {
  return (
    <span className={tone(pctv)}>
      {arrow(pctv)} {change != null ? num(Math.abs(change)) : ''} ({pct(pctv)})
    </span>
  )
}

const SIDE_TABS = [['list', '종목 찾기'], ['chat', '실시간 채팅'], ['talk', '토론'], ['news', '뉴스·공시']]

function Stocks({ code, setCode, initialSide }) {
  const auth = useAuth()
  const [side, setSide] = useState(initialSide ?? 'list') // 오른쪽 패널: 종목 찾기 · 실시간 채팅 · 뉴스·공시
  // 휴대폰: 상세 화면 열림 여부. 주소로 바로 들어오면 상세부터, 단 채팅·뉴스 탭을 지정해 왔으면(#stocks/코드/chat) 그 탭부터
  const [open, setOpen] = useState(() => Boolean(code) && !initialSide)
  // 시세와 채팅은 한 연결로 받아 왼쪽 차트와 오른쪽 채팅이 같이 쓴다
  const live = useLiveStock(code, auth.user?.username ?? '')
  const [name, setName] = useState('')

  // 다른 종목으로 바뀌면(검색·뉴스·뒤로가기) 휴대폰에서도 상세를 연다
  const [prev, setPrev] = useState(code)
  if (prev !== code) {
    setPrev(code)
    if (prev) setOpen(true)
  }
  const pick = (c) => { setCode(c); setOpen(true) }
  const showSide = (t) => { setSide(t); setOpen(false) }

  return (
    <div className="stocks">
      <section className={`card detail-pane ${open ? 'open' : ''}`}>
        {code
          ? <StockDetail key={code} code={code} live={live} onName={setName} onBack={() => setOpen(false)} onSide={showSide} side={side} />
          : <div className="state">목록에서 종목을 골라 주세요</div>}
      </section>

      <section className="card list-pane">
        <nav className="side-tabs">
          {SIDE_TABS.map(([v, l]) => (
            <button key={v} className={side === v ? 'on' : ''} onClick={() => setSide(v)}>
              {l}{v === 'chat' && live.info.viewers > 0 && <small> {live.info.viewers}</small>}
            </button>
          ))}
        </nav>
        {side === 'list' && <StockList code={code} setCode={setCode} pick={pick} quote={live.quote} />}
        {side === 'chat' && (code
          ? <ChatPanel code={code} name={name} live={live} price={live.quote?.price} />
          : <div className="state">종목을 먼저 골라 주세요</div>)}
        {side === 'talk' && (code
          ? <StockDiscuss key={code} code={code} name={name} />
          : <div className="state">종목을 먼저 골라 주세요</div>)}
        {side === 'news' && (code
          ? <NewsPanel key={code} code={code} name={name} onPick={(c) => { setCode(c) }} />
          : <div className="state">종목을 먼저 골라 주세요</div>)}
      </section>
    </div>
  )
}

function StockList({ code, setCode, pick, quote }) {
  const auth = useAuth()
  const [market, setMarket] = useState('ALL')
  const [sort, setSort] = useState('score')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])
  const effSort = query && (sort === 'score' || sort === 'watch') ? 'marcap' : sort
  const [tick, setTick] = useState(0)
  const watchCodes = auth.watch.map((w) => w.code).join(',')
  const listPath = effSort !== 'watch' ? `/api/board?market=${market}&sort=${effSort}&q=${encodeURIComponent(query)}&limit=100`
    : watchCodes ? `/api/board?sort=watch&codes=${watchCodes}` : null
  const list = useApi(listPath, [tick])
  // 목록은 30초마다(배당 일정 확인 중이면 5초마다) 다시 받는다
  const warming = effSort === 'dividend' && list.data?.div_progress?.running
  useEffect(() => {
    const t = setTimeout(() => setTick((n) => n + 1), warming ? 5000 : 30000)
    return () => clearTimeout(t)
  }, [warming, tick])
  const rows = list.data?.rows
  useEffect(() => {
    if (!code && rows?.length) setCode(rows[0].code, true)
  }, [code, rows, setCode])

  const alertText = (c) => {
    const w = auth.watchOf(c)
    if (!w?.above && !w?.below) return <small className="muted">–</small>
    return <small className="alert-cell">{w.above ? `${num(w.above)}↑` : ''}{w.above && w.below ? ' ' : ''}{w.below ? `${num(w.below)}↓` : ''}</small>
  }
  const third = {
    watch: ['알림', (r) => alertText(r.code)],
    score: ['투자매력도', (r) => (r.grade ? <><Grade g={r.grade} /> <small>{r.score}점</small></> : '–')],
    amount: ['거래대금', (r) => eokFmt(r.amount)],
    marcap: ['시가총액', (r) => eokFmt(r.marcap)],
    up: ['거래대금', (r) => eokFmt(r.amount)],
    down: ['거래대금', (r) => eokFmt(r.amount)],
    volume: ['거래량', (r) => `${num(r.volume)}주`],
    dividend: ['배당', (r) => r.div && (
      <span className="div-cell" title={`배당기준일 ${md(r.div.record)}${r.div.confirmed ? ' (공시로 확정)' : ' (지난 일정으로 짐작)'}`}>
        <b className={r.div.d_day <= 14 ? 'up' : ''}>{r.div.d_day === 0 ? 'D-day' : `D-${r.div.d_day}`}</b>
        <small className="muted amt">
          {r.div.per_share ? `${num(r.div.per_share)}원` : ''}{!r.div.confirmed && `${r.div.per_share ? ' · ' : ''}예상`}
        </small>
      </span>
    )],
  }[effSort]
  const prog = list.data?.div_progress

  return (
    <>
      <input className="search" placeholder="종목 이름이나 코드로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="seg full">
        {[['ALL', '전체'], ['KOSPI', '코스피'], ['KOSDAQ', '코스닥']].map(([v, l]) => (
          <button key={v} className={market === v ? 'on' : ''} onClick={() => setMarket(v)}>{l}</button>
        ))}
      </div>
      <div className="chips">
        {SORTS.map(([v, l]) => (
          <button key={v} className={sort === v ? 'on' : ''} onClick={() => setSort(v)}>{l}</button>
        ))}
      </div>
      {effSort === 'score' && list.data && (
        <small className="muted">시가총액 상위 {list.data.universe}종목 중 순위</small>
      )}
      {effSort === 'dividend' && list.data && (
        <small className="muted">
          시가총액 상위 {list.data.universe}종목 중 다음 배당기준일이 가까운 순 · 금액은 1주당
          {prog?.running && ` · 배당 일정 확인 중 (${prog.done}/${prog.total})`}
        </small>
      )}
      {effSort === 'watch' && !auth.user && (
        <div className="state">로그인하면 관심종목을 모아 볼 수 있어요.
          <button className="btn primary sm-top" onClick={() => auth.open('login')}>로그인</button></div>
      )}
      {effSort === 'watch' && auth.user && !watchCodes && (
        <div className="state">아직 담은 종목이 없어요. 종목 이름 옆 ☆를 눌러 담아 보세요.</div>
      )}
      {listPath && <Loading state={list}>
        {(d) => (
          <div className="scroll list-scroll">
            <table className="tbl list">
              <thead>
                <tr><th>#</th><th>종목명</th><th>현재가</th><th>전일대비</th><th>{third[0]}</th></tr>
              </thead>
              <tbody>
                {d.rows.map((x, i) => {
                  // 선택한 종목은 왼쪽 상세와 같은 1초 시세를 쓴다 (두 가격이 다르게 보이지 않게)
                  const r = x.code === code && quote?.price && quote.code === code
                    ? { ...x, close: quote.price, change: quote.change, change_pct: quote.change_pct } : x
                  return (
                  <tr key={r.code} className={r.code === code ? 'sel' : ''} onClick={() => pick(r.code)}>
                    <td className="muted">{i + 1}</td>
                    <td><b>{r.name}</b><small className="mtag">{r.market === 'KOSPI' ? '코스피' : '코스닥'}</small></td>
                    <td>{num(r.close)}</td>
                    <td><Change change={r.change} pctv={r.change_pct} /></td>
                    <td>{third[1](r)}</td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
            {!d.rows.length && <div className="state">찾는 종목이 없어요.</div>}
          </div>
        )}
      </Loading>}
    </>
  )
}

function StockDetail({ code, live, onBack, onName, onSide, side }) {
  const s = useApi(`/api/stock/${code}`)
  const div = useApi(`/api/stock/${code}/dividend`)
  const nd = div.data?.next
  const [tab, setTab] = useState('chart')
  const name = s.data?.name
  useEffect(() => { if (name) onName(name) }, [name, onName])
  return (
    <Loading state={s}>
      {(d) => {
        const q = live.quote
        const price = q?.price ?? d.close
        const chg = q ? q.change : d.change
        const chgPct = q ? q.change_pct : d.change_pct
        const eok = (v) => (v != null ? Math.round(v / 1e8) : null)
        return (
          <>
            <div className="sd-head">
              <button className="back" onClick={onBack} aria-label="목록으로">←</button>
              <div className="sd-title">
                <h2>
                  {d.name} <StarButton code={d.code} /> <small>{d.code}{d.market ? ` · ${d.market === 'KOSPI' ? '코스피' : '코스닥'}` : ''}</small>
                  <DivBadge nd={nd} onClick={() => setTab('info')} />
                </h2>
                <div className="sd-price">
                  <strong key={price} className={`${tone(chgPct)} ${q ? 'flash' : ''}`}>{num(price)}원</strong>
                  {chgPct != null && <span>어제보다 <Change change={chg} pctv={chgPct} /></span>}
                </div>
                <LiveTag q={q} connected={live.info.connected} />
              </div>
              <div className="sd-side">
                {d.attract && (
                  <button className="sd-grade" onClick={() => setTab('attract')}>
                    <small>투자매력도</small>
                    <Grade g={d.attract.grade} size="lg" />
                  </button>
                )}
                <div className="sd-quick">
                  <AlertButton code={d.code} name={d.name} price={price} />
                  <button className={side === 'chat' ? 'on' : ''} onClick={() => onSide('chat')}>💬 채팅</button>
                  <button className={side === 'news' ? 'on' : ''} onClick={() => onSide('news')}>📰 뉴스</button>
                </div>
              </div>
            </div>

            <dl className="sd-stats">
              <div><dt>시가</dt><dd>{num(q?.open ?? d.open)}</dd></div>
              <div><dt>고가</dt><dd className="up">{num(q?.high ?? d.high)}</dd></div>
              <div><dt>저가</dt><dd className="down">{num(q?.low ?? d.low)}</dd></div>
              <div><dt>거래량</dt><dd>{num(q?.volume ?? d.volume)}</dd></div>
              <div><dt>거래대금</dt><dd>{eokFmt(q?.amount != null ? eok(q.amount) : d.amount)}</dd></div>
              <div><dt>시가총액</dt><dd>{eokFmt(q?.marcap != null ? eok(q.marcap) : d.marcap)}</dd></div>
            </dl>

            <nav className="subtabs">
              {[['chart', '차트'], ['attract', '투자매력도'], ['info', '종목정보'], ['whatif', '담기 전 점검']].map(([v, l]) => (
                <button key={v} className={tab === v ? 'on' : ''} onClick={() => setTab(v)}>{l}</button>
              ))}
            </nav>

            {tab === 'chart' && <StockChart code={code} d={d} live={live} />}
            {tab === 'whatif' && <WhatIf code={code} name={d.name} />}
            {tab === 'attract' && <AttractPanel a={d.attract} reasons={d.signal?.reasons} code={code} />}
            {tab === 'info' && (
              <dl className="facts info">
                <dt>시장</dt><dd>{d.market === 'KOSPI' ? '코스피' : d.market === 'KOSDAQ' ? '코스닥' : '–'}</dd>
                <dt>시가총액</dt><dd>{eokFmt(d.marcap)}</dd>
                <dt>1년 최고가</dt><dd className="up">{num(d.high52)}원</dd>
                <dt>1년 최저가</dt><dd className="down">{num(d.low52)}원</dd>
                <dt>이익 대비 주가 (PER)</dt><dd>{d.fund?.per ? `${d.fund.per.toFixed(1)}배` : '–'}</dd>
                <dt>재산 대비 주가 (PBR)</dt><dd>{d.fund?.pbr ? `${d.fund.pbr.toFixed(2)}배` : '–'}</dd>
                <dt>배당수익률</dt><dd>{d.fund?.div != null ? `${d.fund.div.toFixed(2)}%` : '–'}</dd>
                <dt>ROE (자기자본 대비 이익)</dt><dd>{d.fund?.roe != null ? `${d.fund.roe.toFixed(1)}%` : '–'}</dd>
                <DivRows div={div} />
              </dl>
            )}
          </>
        )
      }}
    </Loading>
  )
}

const md = (iso) => (iso ? `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일` : '–')

/** 배당기준일이 14일 안이면 종목 코드 옆에 빨간 'D-n' */
function DivBadge({ nd, onClick }) {
  if (!nd || nd.d_day < 0 || nd.d_day > 14) return null
  const dd = nd.d_day === 0 ? 'D-day' : `D-${nd.d_day}`
  return (
    <button className={`div-badge ${nd.confirmed ? '' : 'guess'}`} onClick={onClick}
      title={`배당기준일 ${md(nd.record)}${nd.confirmed ? '' : '(지난 일정으로 짐작)'} · ${md(nd.last_buy)}까지 산 주식이 받아요${nd.per_share ? ` · 1주당 ${num(nd.per_share)}원${nd.confirmed ? '' : '(지난번)'}` : ''}`}>
      배당 {dd}{nd.confirmed ? '' : ' 예상'}
    </button>
  )
}

/** 종목정보 탭의 배당 줄 */
function DivRows({ div }) {
  if (div.loading) return <><dt>다음 배당</dt><dd className="muted">공시 확인 중…</dd></>
  const nd = div.data?.next
  const last = div.data?.history?.[0]
  if (!nd && !last) return <><dt>다음 배당</dt><dd className="muted">최근 1년 배당 공시가 없어요</dd></>
  return (
    <>
      {nd && (
        <>
          <dt>다음 배당기준일</dt>
          <dd>
            {md(nd.record)} <span className={nd.d_day <= 14 ? 'up' : 'muted'}>(D-{nd.d_day})</span>
            {' '}<small className="muted">{nd.confirmed ? '공시로 확정' : '지난 일정으로 짐작'}</small>
          </dd>
          <dt>받으려면</dt><dd>{md(nd.last_buy)}까지 산 주식 <small className="muted">(결제 2영업일, 공휴일 미반영)</small></dd>
        </>
      )}
      {(nd?.per_share || last?.per_share) && (
        <>
          <dt>{nd?.confirmed ? '1주당 배당금' : '최근 1주당 배당금'}</dt>
          <dd>{num(nd?.confirmed ? nd.per_share : last.per_share)}원 {(nd?.kind || last?.kind) && <small className="muted">{nd?.kind || last?.kind}</small>}</dd>
        </>
      )}
      {nd?.pay && <><dt>지급 예정일</dt><dd>{md(nd.pay)}</dd></>}
    </>
  )
}

/** "● 실시간 13:32:09" 표시 */
function LiveTag({ q, connected }) {
  if (!connected) return <small className="live off">연결 중…</small>
  if (!q) return <small className="live">실시간 시세를 기다리는 중</small>
  const open = q.status === 'OPEN' || q.source === 'kis'
  return (
    <small className={`live ${open ? 'on' : ''}`}>
      <i />{open ? `실시간 ${q.ts}` : `${q.traded_at ? mmdd(q.traded_at) : ''} 마감`} · {q.source === 'kis' ? '한국투자증권' : '네이버 금융'}
    </small>
  )
}

/* ------------------------------------------------------------ 차트 (1초 · 분봉 · 일주월) */

const MINUTE_STEPS = [1, 3, 5, 10, 15, 30, 60]
const INITIAL = { sec: 300, min: 150, day: 120, week: 104, month: 120 }

function StockChart({ code, d, live }) {
  const [unit, setUnit] = useState('min') // sec · min · day · week · month
  const [mstep, setMstep] = useState(1)
  const q = live.quote
  const today = q?.traded_at?.slice(0, 10)

  // 일봉 + 오늘 실시간 값
  const daily = useMemo(() => {
    const bars = d.dates.map((t, i) => ({ t, o: d.ohlc.open[i], h: d.ohlc.high[i], l: d.ohlc.low[i], c: d.ohlc.close[i], v: d.ohlc.volume[i] }))
      .filter((b) => b.c > 0)
    if (q?.price && today && q.open) {
      const lb = bars[bars.length - 1]
      const nb = { t: today, o: q.open, h: q.high, l: q.low, c: q.price, v: q.volume ?? 0 }
      if (lb?.t === today) bars[bars.length - 1] = nb
      else if (!lb || today > lb.t) bars.push(nb)
    }
    return bars
  }, [d, q, today])

  const minutes = useMinuteBars(code, q, unit === 'min')

  let bars = null, note = null
  if (unit === 'sec') {
    const date = today ?? ''
    bars = live.ticks.map((t, i) => {
      const prev = i ? live.ticks[i - 1] : t
      return {
        t: `${date} ${t.ts}`, o: prev.price, c: t.price, h: Math.max(prev.price, t.price), l: Math.min(prev.price, t.price),
        v: i && t.volume != null && prev.volume != null ? Math.max(0, t.volume - prev.volume) : 0,
      }
    })
    note = '이 화면을 연 뒤부터 1초마다 받은 가격이에요. 공급원이 가격을 바꾸지 않은 초는 평평하게 보여요.'
  } else if (unit === 'min') {
    if (minutes.error) return <div className="state err">분 단위 시세를 불러오지 못했어요.</div>
    bars = minutes.bars ? groupMinutes(minutes.bars, mstep) : null
    note = minutes.source && `최근 5거래일 ${mstep}분봉 · ${minutes.source}`
  } else {
    bars = unit === 'day' ? daily : groupDays(daily, unit)
    note = `${unit === 'day' ? '일봉' : unit === 'week' ? '주봉' : '월봉'} · 최근 약 10년`
  }

  return (
    <>
      <div className="chart-bar">
        <div className="legend">
          {unit === 'sec'
            ? <span>1초 차트</span>
            : <><span>이동평균선</span>{MA_LINES.map(([k, col]) => <span key={k} style={{ color: col }}>{k}</span>)}</>}
        </div>
        <span className="seg">
          <button className={unit === 'sec' ? 'on' : ''} onClick={() => setUnit('sec')}>1초</button>
          <select className={`seg-select ${unit === 'min' ? 'on' : ''}`} value={unit === 'min' ? mstep : ''}
            onChange={(e) => { setMstep(+e.target.value); setUnit('min') }} aria-label="분봉 간격">
            {unit !== 'min' && <option value="">분봉</option>}
            {MINUTE_STEPS.map((m) => <option key={m} value={m}>{m === 60 ? '1시간' : `${m}분`}</option>)}
          </select>
          {[['day', '일'], ['week', '주'], ['month', '월']].map(([v, l]) => (
            <button key={v} className={unit === v ? 'on' : ''} onClick={() => setUnit(v)}>{l}</button>
          ))}
        </span>
      </div>
      {unit === 'sec' && live.ticks.length < 2
        ? <div className="state">1초 시세를 모으는 중이에요… ({live.ticks.length}초)</div>
        : !bars ? <div className="state">불러오는 중…</div>
          : <ProChart key={`${unit}${mstep}`} bars={bars} initial={INITIAL[unit]} showMa={unit !== 'sec'} />}
      {note && <p className="note">{note}</p>}
    </>
  )
}

/** 최근 5거래일 1분봉. 처음엔 서버에서 받고, 이후엔 1초 시세로 마지막 봉을 고치거나 새 봉을 붙인다. */
function useMinuteBars(code, quote, active) {
  const res = useApi(active ? `/api/stock/${code}/intraday?days=5` : null)
  const [bars, setBars] = useState(null)
  const lastVol = useRef(null)
  useEffect(() => {
    const day = quote?.traded_at?.slice(0, 10)
    if (!quote?.price || !quote.ts || !day || quote.ts < '09:00:00' || quote.ts > '15:30:59') return
    const t = `${day} ${quote.ts.slice(0, 5)}`, p = quote.price
    const dv = lastVol.current != null && quote.volume != null ? Math.max(0, quote.volume - lastVol.current) : 0
    lastVol.current = quote.volume
    setBars((prev) => {
      const bs = prev ?? res.data?.bars?.map((b) => ({ ...b, t: `${b.d} ${b.t}` }))
      if (!bs) return prev
      const last = bs[bs.length - 1]
      if (last && last.t === t) return [...bs.slice(0, -1), { ...last, c: p, h: Math.max(last.h, p), l: Math.min(last.l, p), v: last.v + dv }]
      if (!last || t > last.t) return [...bs, { t, o: p, h: p, l: p, c: p, v: dv }]
      return bs
    })
  }, [quote, res.data])
  const base = useMemo(() => res.data?.bars?.map((b) => ({ ...b, t: `${b.d} ${b.t}` })), [res.data])
  return { bars: bars ?? base ?? null, error: res.error, source: res.data?.source }
}

/* ------------------------------------------------------------ 뉴스 · 공시 */

const ago = (t) => {
  if (!t) return ''
  const m = Math.round((Date.now() - new Date(t.replace(' ', 'T') + ':00').getTime()) / 60000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간 전`
  return t.slice(5, 10).replace('-', '.')
}
const isFresh = (t) => t && Date.now() - new Date(t.replace(' ', 'T') + ':00').getTime() < 30 * 60000

/** 1분마다 다시 받는 주소 */
function usePolling(path, ms = 60000) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
  return useApi(path, [tick])
}

const NEWS_SCOPES = [['stock', null], ['group', '그룹'], ['industry', '업종'], ['disc', '공시'], ['rank', '순위']]

function NewsPanel({ code, name, onPick }) {
  const [scope, setScope] = useState('stock') // stock · group · industry · disc
  const news = usePolling(scope === 'disc' ? `/api/disclosure/${code}`
    : scope === 'rank' ? '/api/news/rank?size=20' : `/api/news/${code}?scope=${scope}`)
  const group = news.data?.group
  const ind = news.data?.industry
  return (
    <div className="news-pane">
      <div className="seg full">
        {NEWS_SCOPES.map(([v, l]) => (
          <button key={v} className={scope === v ? 'on' : ''} onClick={() => setScope(v)}>{l ?? (name || '이 종목')}</button>
        ))}
      </div>
      {scope === 'group' && news.data && !news.data.companies && (
        <p className="note">{name}은(는) 묶어 볼 그룹 정보가 없어요. 이 종목 뉴스만 보여 드려요.</p>
      )}
      {scope === 'industry' && news.data && !ind && (
        <p className="note">{name}은(는) 업종 정보가 없어요. 이 종목 뉴스만 보여 드려요.</p>
      )}
      {scope === 'industry' && ind && (
        <p className="note ind-head">
          <b>{ind.name}</b> 업종 {ind.count}종목 · 오늘 <b className={tone(ind.change_pct)}>{pct(ind.change_pct)}</b>
          {' '}(<span className="up">{ind.up} 오름</span> · <span className="down">{ind.down} 내림</span>)
        </p>
      )}
      {(scope === 'group' || scope === 'industry') && news.data?.companies && (
        <div className="chips affil">
          <small className="muted">{scope === 'group' ? `${group} 그룹 ${news.data.companies.length}개사` : '시가총액 상위'}</small>
          {news.data.companies.map((c) => (
            <button key={c.code} className={c.code === code ? 'on' : ''} onClick={() => onPick(c.code)}>{c.name}</button>
          ))}
        </div>
      )}
      {scope === 'rank' && news.data && <p className="note">지금 많이 본 경제 뉴스 순위예요 ({news.data.updated} 기준). {name} 관련 뉴스는 강조돼요.</p>}
      {scope === 'rank' ? (
        <Loading state={news}>
          {(d) => !d.items.every((it) => it.rank) ? <div className="state">불러오는 중…</div> : (
            <ol className="rank-news scroll">
              {d.items.map((it) => (
                <li key={it.url} className={it.related.some((r) => r.code === code) ? 'mine' : ''}>
                  <span className={`rk ${it.rank <= 3 ? 'hot' : ''}`}>{it.rank}</span>
                  <div>
                    <a href={it.url} target="_blank" rel="noopener noreferrer">{it.title}</a>
                    <div className="news-meta">
                      {it.related.map((r) => (
                        <button key={r.code} className="co-chip" onClick={() => onPick(r.code)}>
                          {r.name} <em className={tone(r.change_pct)}>{pct(r.change_pct, 1)}</em>
                        </button>
                      ))}
                      <span>{it.office}</span><time>{ago(it.time)}</time>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Loading>
      ) : (
      <Loading state={news}>
        {(d) => (
          <ul className="news-list scroll">
            {d.items.map((it) => (
              <li key={it.id} className={isFresh(it.time) ? 'fresh' : ''}>
                <a href={it.url} target="_blank" rel="noopener noreferrer">
                  {isFresh(it.time) && <span className="new-tag">NEW</span>}
                  <b>{it.title}</b>
                </a>
                <div className="news-meta">
                  {it.companies?.map((c) => (
                    <button key={c.code} className="co-chip" onClick={() => onPick(c.code)}>{c.name}</button>
                  ))}
                  <span>{it.office ?? it.author}</span>
                  <time title={it.time}>{ago(it.time)}</time>
                </div>
              </li>
            ))}
            {!d.items.length && <div className="state">아직 소식이 없어요.</div>}
          </ul>
        )}
      </Loading>
      )}
      <p className="note">1분마다 새로 불러와요. 30분 안에 올라온 소식에는 NEW가 붙어요. 출처: 네이버 금융</p>
    </div>
  )
}

/* ------------------------------------------------------------ 주주 채팅 */

// 익명 이름마다 고정된 색 (생방송 채팅처럼 닉네임 색으로 구분)
const nickColor = (anon) => `hsl(${(parseInt(anon, 16) || 0) % 360} 70% 62%)`

/** 최근 60초 채팅 속도 막대 */
function ChatPulse({ bins }) {
  const max = Math.max(4, ...bins)
  return (
    <svg className="chat-pulse" viewBox="0 0 120 22" preserveAspectRatio="none" aria-hidden="true">
      {bins.map((v, i) => (
        <rect key={i} x={i * 2} y={22 - (v / max) * 20} width="1.4" height={(v / max) * 20 + 0.01} />
      ))}
    </svg>
  )
}

function ChatPanel({ code, name, live, price }) {
  const auth = useAuth()
  const h = auth.holdingOf(code)
  const isAdmin = !!auth.user?.is_admin
  const [text, setText] = useState('')
  const listRef = useRef(null)
  const [editing, setEditing] = useState(false)
  const [readUpTo, setReadUpTo] = useState(null) // 위로 올려 볼 때 마지막으로 본 글 id. null이면 맨 아래를 따라감

  const count = live.messages.length
  const lastId = live.messages[count - 1]?.id
  const stuck = readUpTo == null
  const unread = stuck ? 0 : live.messages.filter((m) => m.id > readUpTo).length
  useEffect(() => {
    const el = listRef.current
    if (el && stuck) el.scrollTop = el.scrollHeight
  }, [lastId, stuck])

  const onScroll = (e) => {
    const el = e.currentTarget
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (atBottom) setReadUpTo(null)
    else if (stuck) setReadUpTo(lastId ?? 0)
  }
  const jump = () => {
    const el = listRef.current
    el.scrollTop = el.scrollHeight
    setReadUpTo(null)
  }
  const submit = (e) => {
    e.preventDefault()
    if (!text.trim()) return
    live.send(text)
    setText('')
    jump()
  }
  const hide = (id) => fetch(`/api/admin/chat/${id}`, { method: 'DELETE' })
  const reportChat = async (id) => {
    if (!confirm('이 글을 신고할까요? 서로 다른 3명이 신고하면 가려져요.')) return
    await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'chat', target_id: id, reason: '채팅 신고' }) })
  }
  // 이 사람 글 안 보기: 지금 화면에서 바로 빼고, 서버는 이후 이 사람의 채팅을 나에게 보내지 않는다
  const [muted, setMuted] = useState(() => new Set())
  const blockChat = async (m) => {
    if (!confirm(`익명${m.anon.slice(0, 4)} 님의 채팅·글을 내 화면에서 뺄까요? 상대에게는 알리지 않아요. 내 계정에서 다시 볼 수 있어요.`)) return
    const r = await fetch('/api/me/blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'chat', target_id: m.id }) })
    if (r.ok) setMuted((s) => new Set(s).add(m.anon))
  }
  const perMin = live.activity.reduce((a, b) => a + b, 0)
  const myRet = h && price ? (price / h.avg_price - 1) * 100 : null
  const canWrite = auth.user && (h || isAdmin) && !editing
  const holders = usePolling(`/api/holders/${code}`, 60000).data?.holders

  return (
    <section className="chat live-chat">
      <div className="chat-head">
        <span className="live-pill">LIVE</span>
        <h3>{name} 주주 채팅</h3>
        <span className="chat-stat">
          {holders > 0 && <>주주 <b>{num(holders)}</b>명 · </>}<b>{num(live.info.viewers)}</b>명 시청 · 분당 <b>{num(perMin)}</b>개
        </span>
        <ChatPulse bins={live.activity} />
      </div>
      {live.info.demo && <p className="demo-note">데모 대화가 켜져 있어요. 자동으로 만든 체험용 글이 섞여 있어요.</p>}

      <div className="chat-wrap">
        <div className="chat-list" ref={listRef} onScroll={onScroll}>
          {count === 0 && <div className="state">아직 대화가 없어요. 첫 글을 남겨 보세요.</div>}
          {live.messages.filter((m) => !muted.has(m.anon)).map((m) => (
            <div key={m.id} className={`line ${m.anon === live.info.me ? 'mine' : ''} ${m.admin ? 'admin' : ''}`}>
              <time>{m.time}</time>
              {m.admin
                ? <b className="nick staff">운영자</b>
                : <b className="nick" style={{ color: nickColor(m.anon) }}>익명{m.anon.slice(0, 4)}</b>}
              {!m.admin && <span className="qty">{num(m.qty)}주</span>}
              {m.ret_pct != null && <span className={`ret ${tone(m.ret_pct)}`}>{pct(m.ret_pct, 1)}</span>}
              {m.verified && <span className="vmark" title="증권사 확인">✔</span>}
              <span className="txt">{m.text}</span>
              {isAdmin && <button className="hide" onClick={() => hide(m.id)} aria-label="이 글 숨기기">숨기기</button>}
              {auth.user && !isAdmin && !m.admin && m.anon !== live.info.me && (
                <>
                  <button className="hide" onClick={() => reportChat(m.id)} aria-label="이 글 신고">신고</button>
                  <button className="hide" onClick={() => blockChat(m)} aria-label="이 사람 글 안 보기">안 보기</button>
                </>
              )}
            </div>
          ))}
        </div>
        {!stuck && unread > 0 && <button className="new-msgs" onClick={jump}>새 글 {unread > 99 ? '99+' : unread}개 ↓</button>}
      </div>
      {live.error && <p className="form-err chat-err">{live.error}</p>}

      {!auth.user ? (
        <div className="chat-cta">
          <span>주주 채팅은 회원만 쓸 수 있어요. 아이디는 채팅에 나오지 않아요.</span>
          <button className="btn primary" onClick={() => auth.open('login')}>로그인 / 회원가입</button>
        </div>
      ) : !canWrite ? (
        <HoldingForm code={code} h={h} price={price} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="chat-me">
            {h ? (
              <>
                <span>나: <b>익명{live.info.me?.slice(0, 4)}</b> · {num(h.qty)}주 · 평균 {num(h.avg_price)}원 ·
                  지금 <b className={tone(myRet)}>{pct(myRet, 1)}</b></span>
                <SourceBadge source={h.source} />
                {h.source !== 'kis' && <button className="btn link sm" onClick={() => setEditing(true)}>수정</button>}
              </>
            ) : <span>관리자로 쓰면 <b>운영자</b>로 표시돼요</span>}
          </div>
          <form className="chat-input" onSubmit={submit}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200}
              placeholder="채팅을 입력하세요 (링크·연락처는 쓸 수 없어요)" />
            <button className="btn primary" disabled={!live.info.connected}>보내기</button>
          </form>
        </>
      )}
    </section>
  )
}

function HoldingForm({ code, h, price, onDone }) {
  const auth = useAuth()
  const [qty, setQty] = useState(h?.qty ?? '')
  const [avg, setAvg] = useState(h?.avg_price ?? (price ? Math.round(price) : ''))
  const [err, setErr] = useState(null)
  const save = async (e) => {
    e.preventDefault()
    try { await auth.saveHolding(code, qty, avg); onDone() } catch (x) { setErr(x.message) }
  }
  return (
    <form className="holding-form" onSubmit={save}>
      <p className="note">이 종목을 가지고 있으면 수량과 평균 단가를 적어 주세요. 채팅에 수량과 수익률이 익명으로 표시돼요.
        증권사를 연결하면 <b>증권사 확인</b> 표시가 붙어요.</p>
      <div className="row">
        <label>수량<input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} required /></label>
        <label>평균 단가(원)<input type="number" min="1" value={avg} onChange={(e) => setAvg(e.target.value)} required /></label>
        <button className="btn primary">등록</button>
        {h && <button type="button" className="btn link sm" onClick={onDone}>취소</button>}
        <button type="button" className="btn link sm" onClick={() => auth.open('account')}>증권사 연결</button>
      </div>
      {err && <p className="form-err">{err}</p>}
    </form>
  )
}

/** 특징 카드 (참고 영상 2): 어두운 카드, 모서리 괄호, 선택하거나 올리면 크림색 */
function FeatureCard({ no, title, active, onSelect, score, children }) {
  return (
    <button type="button" className={`fcard ${active ? 'on' : ''}`} onClick={onSelect} aria-pressed={active}>
      <span className="fcard-head"><b>{title}</b><small>{no}</small></span>
      <span className="fcard-body">
        <i className="br tl" /><i className="br tr" /><i className="br bl" /><i className="br brr" />
        {children}
      </span>
      <span className="fcard-score"><b><CountNum value={score} /></b><small>점</small></span>
    </button>
  )
}

// 각 항목 순위(0~100, 높을수록 좋음)를 쉬운 이름으로
const PART_NAMES = {
  fin: ['이익 대비 주가', '재산 대비 주가', '자기자본 대비 이익', '이익 증가', '배당'],
  chart: [null, '6개월 흐름', '코스피 대비 흐름', '거래량'], // 첫 칸(평균 주가선 배열)은 순위가 아닌 점수라 뺀다
}

/** 점수를 올린 항목과 깎은 항목 (등급이 높은데 약한 숫자가 보일 때 이유가 보이게) */
function StrongWeak({ a }) {
  const items = []
  for (const k of ['fin', 'chart']) {
    a[k]?.ranks?.forEach((v, i) => v != null && PART_NAMES[k][i] && items.push({ name: PART_NAMES[k][i], v }))
  }
  if (items.length < 2) return null
  items.sort((x, y) => y.v - x.v)
  const best = items.slice(0, 2), worst = items.slice(-2).reverse()
  const lvl = (v) => (v >= 50 ? `상위 ${Math.max(1, Math.round(100 - v))}%` : `하위 ${Math.max(1, Math.round(v))}%`)
  return (
    <p className="note strong-weak">
      점수를 올린 항목: {best.map((x) => <b key={x.name} className="sw-good">{x.name}({lvl(x.v)})</b>)}
      <br />점수를 깎은 항목: {worst.map((x) => <b key={x.name} className="sw-bad">{x.name}({lvl(x.v)})</b>)}
      <br /><small className="muted">등급은 여러 항목을 합친 상대 순위라, 약한 항목이 있어도 높게 나올 수 있어요.</small>
    </p>
  )
}

function AttractPanel({ a, reasons, code }) {
  const [part, setPart] = useState(a?.fin ? 'fin' : 'chart')
  if (!a) {
    return <p className="note">이 종목은 투자매력도를 계산하는 대상(시가총액 상위 종목)에 들어 있지 않아요.</p>
  }
  const h = a.history
  const delta = h.length >= 2 ? h[h.length - 1].score - h[h.length - 2].score : null
  const cur = a[part] ?? a.chart
  const pctTxt = (v, dgt = 1) => (v == null ? '–' : pct(v, dgt))
  const rows = {
    fin: [
      ['ROE (자기자본 대비 이익)', cur.roe == null ? '–' : `${cur.roe.toFixed(1)}%`],
      ['이익 대비 주가 (PER)', cur.per ? `${cur.per.toFixed(1)}배` : '적자'],
      ['재산 대비 주가 (PBR)', cur.pbr ? `${cur.pbr.toFixed(2)}배` : '–'],
      ['배당수익률', cur.div == null ? '–' : `${cur.div.toFixed(2)}%`],
      ['주당순이익 1년 증가율', pctTxt(cur.eps_growth)],
    ],
    chart: [
      ['이동평균선 배열', cur.trend == null ? '–' : `${cur.trend}점`],
      ['6개월 흐름 (최근 한 달 제외)', pctTxt(cur.mom6)],
      ['코스피 대비 (3개월)', pctTxt(cur.rs3)],
      ['최근 거래량 (평소 대비)', cur.vol_ratio == null ? '–' : `${Math.round(cur.vol_ratio * 100)}%`],
    ],
    flow: [
      ['외국인 (전일)', signedWon(cur.foreign_1d)],
      ['기관 (전일)', signedWon(cur.inst_1d)],
      ['외국인 (최근 20일)', signedWon(cur.foreign_20d)],
      ['기관 (최근 20일)', signedWon(cur.inst_20d)],
      ['시가총액 대비 순매수 (20일)', cur.flow_pct == null ? '–' : pct(cur.flow_pct, 2)],
    ],
  }[part]

  return (
    <div className="attract">
      <p className="att-valid">
        <b>참고:</b> 같은 규칙으로 2015~2026년 매달 다시 계산해 보니, 점수 상위 20% 종목과 하위 20% 종목의 다음 달 수익률에 <b>뚜렷한 차이가 없었어요</b>.
        이 점수는 앞날을 맞히는 숫자가 아니라 지금의 재무·차트·수급을 한눈에 비교하는 상대 순위예요. <a href="#backtest">과거 검증 보기</a>
      </p>
      <div className="att-cards">
        <div>
          <small>점수</small>
          <b>{a.score}점</b>
          {delta != null && delta !== 0 && <em className={tone(delta)}>{arrow(delta)} {Math.abs(delta)}</em>}
        </div>
        <div><small>등급</small><Grade g={a.grade} size="lg" /></div>
        <div><small>전체 순위</small><b>{a.rank}위</b><em className="muted">/ {a.rank_of}종목</em></div>
      </div>
      <StrongWeak a={a} />
      {h.length >= 2
        ? <MiniLine data={h.map((x) => x.score)} unit="점" color="var(--accent)" />
        : <small className="muted">점수 변화 그래프는 날마다 기록이 쌓이면 나타나요.</small>}

      <h3>분석 점수</h3>
      <div className="fcards">
        {a.fin && (
          <FeatureCard no="001" title="재무 분석" active={part === 'fin'} onSelect={() => setPart('fin')} score={a.fin.score}>
            <IsoBars values={a.fin.ranks} labels={['PER', 'PBR', 'ROE', '이익↑', '배당']} />
          </FeatureCard>
        )}
        <FeatureCard no="002" title="차트 분석" active={part === 'chart'} onSelect={() => setPart('chart')} score={a.chart.score}>
          <DialCone score={a.chart.score} />
        </FeatureCard>
        {a.flow && (
          <FeatureCard no="003" title="수급 분석" active={part === 'flow'} onSelect={() => setPart('flow')} score={a.flow.score}>
            <IsoPie score={a.flow.score} />
          </FeatureCard>
        )}
      </div>
      <dl className="att-rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>

      {reasons?.length > 0 && (
        <>
          <h3>최근 주가 흐름</h3>
          <ul className="brief">{reasons.map((x) => <li key={x}>{x}</li>)}</ul>
        </>
      )}
      <AttractRank code={code} />
      <p className="note">
        점수는 시가총액 상위 종목끼리 비교한 상대 순위예요. 계산 규칙은 공개돼 있고,
        앞으로의 주가를 예측하거나 매매를 권하지 않아요.
      </p>
    </div>
  )
}

/** 투자매력도 순위: 상위 10종목과 이 종목 앞뒤 */
function AttractRank({ code }) {
  const { data: d } = useApi(`/api/rank/attract?code=${code}&limit=10`)
  if (!d) return null
  const inTop = d.top.some((x) => x.code === code)
  const Row = ({ x }) => (
    <li className={x.code === code ? 'mine' : ''}>
      <button onClick={() => { location.hash = `#stocks/${x.code}` }}>
        <span className={`rk ${x.rank <= 3 ? 'hot' : ''}`}>{x.rank}</span>
        <b>{x.name}</b>
        <Grade g={x.grade} />
        <span className="ar-score">{x.score}점</span>
        <em className={tone(x.ret20)}>한 달 {pct(x.ret20, 1)}</em>
      </button>
    </li>
  )
  return (
    <>
      <h3>투자매력도 순위 <small className="muted">{d.total}종목 · {d.asof} 마감</small></h3>
      <ol className="att-rank">
        {d.top.map((x) => <Row key={x.code} x={x} />)}
        {!inTop && d.near.length > 0 && <li className="gap">⋯</li>}
        {!inTop && d.near.map((x) => <Row key={x.code} x={x} />)}
      </ol>
    </>
  )
}
