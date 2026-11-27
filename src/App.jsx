import { useCallback, useEffect, useState } from 'react'
import './App.css'
import { AccountButton, AuthProvider } from './auth.jsx'
import { WatchAlerts, WatchCard } from './watch.jsx'
import { HotRoomsCard, useWide } from './home.jsx'
import { FxPage } from './fxpage.jsx'
import { MyStocksPage } from './mystocks.jsx'
import { LegalLinks } from './legal.jsx'
import { WeatherIcon } from './weather.jsx'
import { BoardPage } from './board.jsx'
import { Backtest } from './backtest.jsx'
import { Dashboard } from './dashboard.jsx'
import { GlobalSearch, IndexStrip, Refresh } from './header.jsx'
import { Stocks } from './stocks.jsx'

const TABS = [
  { key: 'dash', label: '홈' },
  { key: 'my', label: '내 주식' },
  { key: 'board', label: '커뮤니티' },
  { key: 'stocks', label: '종목' },
  { key: 'fx', label: '환율' },
  { key: 'backtest', label: '과거 검증' },
]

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
