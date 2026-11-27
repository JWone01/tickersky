/** 헤더: 지수 띠, 공통 검색, 새로고침 버튼 (App.jsx에서 나눔) */
import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth.jsx'
import { WEATHER, WeatherIcon } from './weather.jsx'
import { bandOf, num, pct, tone, useApi, useLiveMarket, usePolling } from './lib.js'
import { arrow, mmdd, stamp } from './format.js'

/** 헤더 아래 지수 띠 */
export function IndexStrip({ onHome }) {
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

/** 헤더 공통 검색: 어느 화면에서나 종목 이름·코드로 바로 들어간다 */
export function GlobalSearch({ onPick }) {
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

export function Refresh({ onDone }) {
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
