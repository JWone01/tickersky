import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { num, useWidth } from './lib.js'

/*
 * 조작 가능한 캔들 차트
 * - 마우스 휠: 커서 위치를 기준으로 확대·축소   - 끌기: 좌우 이동   - 두 번 누르기: 처음 보기
 * - 십자선: 커서 높이의 가격(오른쪽 축)과 그 봉의 시각(아래 축)
 * - 측정: '측정' 버튼을 켜거나 Shift를 누른 채 끌면 두 지점 사이의 가격 차이·등락률·봉 개수
 * - 화면에 보이는 구간의 최고·최저가와 지금 가격 대비 차이
 * bars: [{t, o, h, l, c, v}]  t는 'YYYY-MM-DD' · 'YYYY-MM-DD HH:MM' · 'YYYY-MM-DD HH:MM:SS'
 */

export const MA_LINES = [[5, 'var(--greed-1)'], [20, 'var(--up)'], [60, 'var(--fear-1)'], [120, '#8b5cf6']]
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const L = 4, R = 78, T = 26, H = 300, GAP = 22, VH = 70, AX = 22

function rolling(c, n) {
  const out = new Array(c.length).fill(null)
  let s = 0
  for (let i = 0; i < c.length; i++) {
    s += c[i]
    if (i >= n) s -= c[i - n]
    if (i >= n - 1) out[i] = s / n
  }
  return out
}

// 눈금 후보: 연 > 월 > 일 > 시 > 10분 > 분 > 15초 순으로 중요
function tickOf(prev, cur) {
  if (cur.slice(0, 4) !== prev.slice(0, 4)) return [6, cur.slice(0, 4)]
  if (cur.slice(5, 7) !== prev.slice(5, 7)) return [5, `${+cur.slice(5, 7)}월`]
  if (cur.slice(8, 10) !== prev.slice(8, 10)) return [4, `${+cur.slice(5, 7)}.${+cur.slice(8, 10)}`]
  if (cur.length < 16) return null
  if (cur.slice(11, 13) !== prev.slice(11, 13)) return [3, `${+cur.slice(11, 13)}시`]
  if (cur.slice(14, 16) !== prev.slice(14, 16)) return [+cur.slice(15, 16) === 0 ? 2 : 1, cur.slice(11, 16)]
  if (cur.length >= 19 && +cur.slice(17, 19) % 15 === 0) return [0, cur.slice(11, 19)]
  return null
}

const timeLabel = (t) => (t.length >= 19 ? t.slice(11) : t.length >= 16 ? t.slice(5).replace('-', '.') : t)

export function ProChart({ bars, initial = 120, showMa = true }) {
  const [ref, width] = useWidth()
  const svgRef = useRef(null)
  const n = bars.length
  const [view, setView] = useState({ end: null, count: initial }) // end가 null이면 최신 봉을 따라간다
  const [hover, setHover] = useState(null)
  const [measureOn, setMeasureOn] = useState(false)
  const [ruler, setRuler] = useState(null)
  const drag = useRef(null)
  const geom = useRef({})
  const clipId = useId()

  const W = width || 600
  const plotW = W - L - R
  const minCount = Math.min(12, n)
  const count = clamp(view.count, minCount, Math.max(minCount, n))
  const end = view.end == null ? n : clamp(view.end, count, n)
  const first = end - count // 왼쪽 끝 (소수)
  const step = plotW / count
  const i0 = Math.max(0, Math.floor(first)), i1 = Math.min(n - 1, Math.ceil(end) - 1)
  const x = (i) => L + (i - first + 0.5) * step

  const mas = useMemo(() => {
    if (!showMa) return []
    const c = bars.map((b) => b.c)
    return MA_LINES.map(([k, col]) => [k, col, rolling(c, k)])
  }, [bars, showMa])

  // 보이는 구간의 범위
  let lo = Infinity, hi = -Infinity, hiI = i0, loI = i0, vmax = 1
  for (let i = i0; i <= i1; i++) {
    const b = bars[i]
    if (b.h > hi) { hi = b.h; hiI = i }
    if (b.l < lo) { lo = b.l; loI = i }
    if (b.v > vmax) vmax = b.v
  }
  const barHi = hi, barLo = lo
  for (const [, , a] of mas) for (let i = i0; i <= i1; i++) if (a[i] != null) { hi = Math.max(hi, a[i]); lo = Math.min(lo, a[i]) }
  const pad = (hi - lo) * 0.06 || hi * 0.01 || 1
  lo -= pad; hi += pad
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T)
  const priceAt = (py) => lo + (1 - (py - T) / (H - T)) * (hi - lo)
  const vy = (v) => H + GAP + VH - (v / vmax) * VH
  const bw = Math.max(1, step * 0.66)
  const last = bars[n - 1]

  useEffect(() => { geom.current = { n, plotW, first, count, step, priceAt } })

  // 휠 확대·축소 (passive가 아니어야 페이지가 같이 스크롤되지 않는다)
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e) => {
      e.preventDefault()
      const g = geom.current
      const rect = el.getBoundingClientRect()
      const fx = clamp((e.clientX - rect.left - L) / g.plotW, 0, 1)
      setView((v) => {
        const cnt = clamp(v.count, Math.min(12, g.n), g.n)
        const e0 = v.end == null ? g.n : clamp(v.end, cnt, g.n)
        const next = clamp(cnt * Math.exp(e.deltaY * 0.0015), Math.min(12, g.n), g.n)
        const anchor = e0 - cnt + fx * cnt
        const ne = clamp(anchor + (1 - fx) * next, next, g.n)
        return { count: next, end: ne >= g.n - 0.01 ? null : ne }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [width])

  const point = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left, py = e.clientY - rect.top
    const i = clamp(Math.floor(first + (px - L) / step), i0, i1)
    return { px, py, i }
  }
  const onDown = (e) => {
    if (e.button !== 0) return
    const p = point(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (measureOn || e.shiftKey) {
      const price = priceAt(clamp(p.py, T, H))
      setRuler({ i1: p.i, p1: price, i2: p.i, p2: price, active: true })
    } else {
      drag.current = { px: p.px, end, count }
    }
  }
  const onMove = (e) => {
    const p = point(e)
    setHover(p)
    if (ruler?.active) setRuler((r) => ({ ...r, i2: p.i, p2: priceAt(clamp(p.py, T, H)) }))
    else if (drag.current) {
      const d = drag.current
      const ne = clamp(d.end - (p.px - d.px) / (plotW / d.count), d.count, n)
      setView({ count: d.count, end: ne >= n - 0.01 ? null : ne })
    }
  }
  const onUp = () => {
    drag.current = null
    if (ruler?.active) setRuler((r) => (r.i1 === r.i2 && Math.abs(r.p1 - r.p2) < 1e-9 ? null : { ...r, active: false }))
  }
  const reset = () => { setView({ end: null, count: initial }); setRuler(null) }

  // 캔들·거래량·이동평균은 마우스가 움직일 때마다 다시 그리지 않는다
  const body = useMemo(() => {
    const out = []
    for (let i = i0; i <= i1; i++) {
      const b = bars[i]
      const col = b.c >= b.o ? 'var(--up)' : 'var(--down)'
      const top = y(Math.max(b.o, b.c)), bot = y(Math.min(b.o, b.c))
      out.push(
        <g key={i}>
          <line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} stroke={col} />
          <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} fill={col} />
          <rect x={x(i) - bw / 2} y={vy(b.v)} width={bw} height={H + GAP + VH - vy(b.v)} fill={col} opacity="0.5" />
        </g>,
      )
    }
    const lines = mas.map(([k, col, a]) => {
      let d = ''
      for (let i = i0; i <= i1; i++) if (a[i] != null) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(a[i]).toFixed(1)}`
      return <path key={k} d={d} fill="none" stroke={col} strokeWidth="1.2" />
    })
    return <>{out}{lines}</>
  }, [bars, mas, i0, i1, first, step, lo, hi, vmax, W]) // eslint-disable-line react-hooks/exhaustive-deps

  // 아래 축 눈금: 중요한 경계부터, 64px보다 가까우면 버린다
  const ticks = useMemo(() => {
    const cands = []
    for (let i = Math.max(1, i0); i <= i1; i++) {
      const t = tickOf(bars[i - 1].t, bars[i].t)
      if (t) cands.push([t[0], t[1], i])
    }
    cands.sort((a, b) => b[0] - a[0])
    const picked = []
    for (const c of cands) if (picked.every((p) => Math.abs(x(p[2]) - x(c[2])) >= 64)) picked.push(c)
    return picked
  }, [bars, i0, i1, first, step]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!n) return <div className="state">표시할 시세가 없어요.</div>

  const hv = hover && hover.i >= i0 && hover.i <= i1 ? bars[hover.i] : last
  const hvPrev = hover ? bars[hover.i - 1] : bars[n - 2]
  const hvChg = hvPrev ? (hv.c / hvPrev.c - 1) * 100 : null
  const vsNow = (p) => `${p >= last.c ? '+' : ''}${((p / last.c - 1) * 100).toFixed(2)}%`
  const inPrice = hover && hover.py >= T && hover.py <= H
  const labelX = (i) => clamp(x(i), L + 50, W - R - 50)

  let rulerEl = null
  if (ruler) {
    const xa = x(ruler.i1), xb = x(ruler.i2), ya = y(ruler.p1), yb = y(ruler.p2)
    const diff = ruler.p2 - ruler.p1, pctv = (ruler.p2 / ruler.p1 - 1) * 100
    const col = diff >= 0 ? 'var(--up)' : 'var(--down)'
    const span = Math.abs(ruler.i2 - ruler.i1)
    const tx = clamp((xa + xb) / 2, L + 90, W - R - 90), ty = clamp(Math.min(ya, yb) - 10, T + 34, H)
    rulerEl = (
      <g className="ruler">
        <rect x={Math.min(xa, xb)} y={Math.min(ya, yb)} width={Math.abs(xb - xa)} height={Math.abs(yb - ya)} fill={col} opacity="0.12" />
        <line x1={xa} y1={ya} x2={xb} y2={yb} stroke={col} strokeWidth="1.5" strokeDasharray="4 3" />
        <circle cx={xa} cy={ya} r="3" fill={col} /><circle cx={xb} cy={yb} r="3" fill={col} />
        <g transform={`translate(${tx},${ty})`}>
          <rect x="-88" y="-32" width="176" height="34" rx="6" className="tip-bg" />
          <text y="-17" textAnchor="middle" className="tip-txt" style={{ fill: col }}>
            {diff >= 0 ? '+' : ''}{num(Math.round(diff))}원 ({pctv >= 0 ? '+' : ''}{pctv.toFixed(2)}%)
          </text>
          <text y="-4" textAnchor="middle" className="tip-sub">{num(Math.round(ruler.p1))} → {num(Math.round(ruler.p2))} · {span}봉</text>
        </g>
      </g>
    )
  }

  return (
    <div ref={ref} className="chart pro">
      <div className="pro-bar">
        <div className="candle-info">
          <span>{timeLabel(hv.t)}</span>
          <span>시 {num(hv.o)}</span><span>고 <em className="up">{num(hv.h)}</em></span>
          <span>저 <em className="down">{num(hv.l)}</em></span><span>종 <b>{num(hv.c)}</b></span>
          {hvChg != null && <span className={hvChg >= 0 ? 'up' : 'down'}>{hvChg >= 0 ? '+' : ''}{hvChg.toFixed(2)}%</span>}
          <span>거래량 {num(hv.v)}</span>
        </div>
        <div className="pro-tools">
          <button className={measureOn ? 'on' : ''} onClick={() => { setMeasureOn(!measureOn); setRuler(null) }}
            title="두 지점을 끌어서 가격 차이 재기 (Shift+끌기로도 가능)">📏 측정</button>
          <button onClick={reset} title="처음 보기 (차트를 두 번 눌러도 돼요)">⟲</button>
        </div>
      </div>
      {width > 0 && (
        <svg ref={svgRef} width={W} height={H + GAP + VH + AX} className={`pro-svg ${measureOn ? 'measure' : ''}`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)}
          onDoubleClick={reset} role="img" aria-label="주가 차트. 휠로 확대·축소, 끌어서 이동">
          <defs><clipPath id={clipId}><rect x={L} y={0} width={plotW} height={H + GAP + VH} /></clipPath></defs>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const v = lo + pad + (hi - lo - 2 * pad) * t
            return (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" />
                <text x={W - R + 6} y={y(v) + 4} className="axis">{num(Math.round(v))}</text>
              </g>
            )
          })}
          <line x1={L} x2={W - R} y1={H + GAP - 2} y2={H + GAP - 2} stroke="var(--line)" />
          <text x={L + 2} y={H + GAP + 10} className="axis">거래량</text>
          <text x={W - R + 6} y={H + GAP + 10} className="axis">{num(vmax)}</text>
          <g clipPath={`url(#${clipId})`}>{body}</g>
          {ticks.map(([, label, i]) => (
            <text key={i} x={x(i)} y={H + GAP + VH + 15} className="axis" textAnchor="middle">{label}</text>
          ))}

          {/* 보이는 구간 최고·최저 */}
          <text x={labelX(hiI)} y={y(barHi) - 5} className="axis mark up" textAnchor="middle">최고 {num(barHi)} ({vsNow(barHi)})</text>
          <text x={labelX(loI)} y={y(barLo) + 14} className="axis mark down" textAnchor="middle">최저 {num(barLo)} ({vsNow(barLo)})</text>

          {/* 지금 가격 */}
          {last.c >= lo && last.c <= hi && (
            <>
              <line x1={L} x2={W - R} y1={y(last.c)} y2={y(last.c)} stroke="var(--muted)" strokeDasharray="2 3" />
              <rect x={W - R + 2} y={y(last.c) - 9} width={R - 4} height={18} rx="4" fill={last.c >= last.o ? 'var(--up)' : 'var(--down)'} />
              <text x={W - R + 6} y={y(last.c) + 4} className="axis now">{num(last.c)}</text>
            </>
          )}

          {rulerEl}

          {/* 십자선 */}
          {hover && hover.i >= i0 && hover.i <= i1 && (
            <g className="cross">
              <line x1={x(hover.i)} x2={x(hover.i)} y1={T} y2={H + GAP + VH} />
              {inPrice && <line x1={L} x2={W - R} y1={hover.py} y2={hover.py} />}
              {inPrice && (
                <>
                  <rect x={W - R + 2} y={hover.py - 9} width={R - 4} height={18} rx="4" className="cross-box" />
                  <text x={W - R + 6} y={hover.py + 4} className="axis cross-txt">{num(Math.round(priceAt(hover.py)))}</text>
                </>
              )}
              <rect x={clamp(x(hover.i) - 52, L, W - R - 104)} y={H + GAP + VH + 3} width="104" height="17" rx="4" className="cross-box" />
              <text x={clamp(x(hover.i), L + 52, W - R - 52)} y={H + GAP + VH + 15} textAnchor="middle" className="axis cross-txt">
                {timeLabel(bars[hover.i].t)}
              </text>
            </g>
          )}
        </svg>
      )}
      <p className="pro-hint">휠: 확대·축소 · 끌기: 이동 · {measureOn ? '끌어서 재기' : 'Shift+끌기: 측정'} · 두 번 누르기: 처음 보기 · {count < n ? `${Math.round(count)}/${n}봉 보는 중` : `${n}봉 전체`}</p>
    </div>
  )
}

// ---------------------------------------------------------------- 봉 묶기

/** 1분봉 → k분봉. t: 'YYYY-MM-DD HH:MM' */
export function groupMinutes(bars, k) {
  if (k === 1) return bars
  const out = []
  let cur = null, key = null
  for (const b of bars) {
    const mins = +b.t.slice(11, 13) * 60 + +b.t.slice(14, 16) - 540
    const slot = Math.floor(mins / k)
    const kk = b.t.slice(0, 10) + slot
    if (kk !== key) {
      const m = slot * k + 540
      cur = { t: `${b.t.slice(0, 10)} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }
      out.push(cur); key = kk
    } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v
    }
  }
  return out
}

/** 일봉 → 주봉(week) · 월봉(month) */
export function groupDays(bars, unit) {
  const keyOf = unit === 'month'
    ? (t) => t.slice(0, 7)
    : (t) => {
      const d = new Date(`${t}T00:00:00`)
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
      return d.toDateString()
    }
  const out = []
  let cur = null, key = null
  for (const b of bars) {
    const k = keyOf(b.t)
    if (k !== key) { cur = { ...b }; out.push(cur); key = k } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v
    }
  }
  return out
}
