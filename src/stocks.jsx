/** 종목 탭: 목록, 종목 상세(차트·투자매력도·종목정보·담기 전 점검 탭), 배당 D-day (App.jsx에서 나눔) */
import { useEffect, useState } from 'react'
import { useAuth } from './auth.jsx'
import { AlertButton, StarButton } from './watch.jsx'
import { WhatIf } from './diagnose.jsx'
import { StockDiscuss } from './board.jsx'
import { num, tone, useApi, useLiveStock } from './lib.js'
import { AttractPanel } from './attract.jsx'
import { ChatPanel } from './chat.jsx'
import { SORTS, eokFmt, md, mmdd } from './format.js'
import { StockChart } from './stockchart.jsx'
import { NewsPanel } from './stocknews.jsx'
import { Change, Grade, Loading } from './ui.jsx'

const SIDE_TABS = [['list', '종목 찾기'], ['chat', '실시간 채팅'], ['talk', '토론'], ['news', '뉴스·공시']]

export function Stocks({ code, setCode, initialSide }) {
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
