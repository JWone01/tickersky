/** 종목 차트: 1초·분·일·주·월 봉과 1분봉 이어 붙이기 (App.jsx에서 나눔) */
import { useEffect, useMemo, useRef, useState } from 'react'
import { MA_LINES, ProChart, groupDays, groupMinutes } from './prochart.jsx'
import { useApi } from './lib.js'

const MINUTE_STEPS = [1, 3, 5, 10, 15, 30, 60]

const INITIAL = { sec: 300, min: 150, day: 120, week: 104, month: 120 }

export function StockChart({ code, d, live }) {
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
