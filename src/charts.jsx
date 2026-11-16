import { useState } from 'react'
import { BANDS, bandOf, num, useWidth } from './lib.js'

const scale = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0)
const extent = (arr) => {
  const xs = arr.filter((v) => v != null)
  return [Math.min(...xs), Math.max(...xs)]
}
const path = (ys, x, y) =>
  ys.reduce((acc, v, i) => (v == null ? acc : acc + `${acc ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`), '')

/** 반원 게이지 */
export function Gauge({ score }) {
  const W = 260, H = 150, cx = W / 2, cy = 135, R = 110, r = 80
  const pt = (v, rad) => {
    const a = Math.PI * (1 - v / 100)
    return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)]
  }
  const arc = (from, to) => {
    const [x0, y0] = pt(from, R), [x1, y1] = pt(to, R), [x2, y2] = pt(to, r), [x3, y3] = pt(from, r)
    return `M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 0 0 ${x3},${y3} Z`
  }
  const [nx, ny] = pt(score, R + 6)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="gauge" role="img" aria-label={`심리 지수 ${score}점`}>
      {BANDS.map((b) => (
        <path key={b.name} d={arc(b.from + 0.6, b.to - 0.6)} fill={b.color} opacity={bandOf(score) === b ? 1 : 0.28} />
      ))}
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="var(--text)" strokeWidth="3" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="6" fill="var(--text)" />
    </svg>
  )
}

/** 20일 스파크라인 */
export function Spark({ data, w = 90, h = 28 }) {
  if (!data?.length) return null
  const [lo, hi] = extent(data)
  const x = scale(0, data.length - 1, 1, w - 1), y = scale(lo, hi, h - 2, 2)
  const color = data[data.length - 1] >= data[0] ? 'var(--up)' : 'var(--down)'
  return (
    <svg width={w} height={h} className="spark" aria-hidden="true">
      <path d={path(data, x, y)} fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  )
}

/** 작은 추이 선 차트 (폭 자동, 최소·최대 표시) */
export function MiniLine({ data, height = 90, unit = '', color = 'var(--accent)', baseline }) {
  const [ref, width] = useWidth()
  const W = width || 300, H = height, L = 4, R = 44, T = 6, B = 6
  const [lo, hi] = extent(baseline != null ? [...data, baseline] : data)
  const x = scale(0, data.length - 1, L, W - R), y = scale(lo, hi, H - B, T)
  const fmt = (v) => `${v.toFixed(Math.abs(hi) < 10 ? 2 : 0)}${unit}`
  return (
    <div ref={ref} className="chart">
      {width > 0 && (
        <svg width={W} height={H} aria-hidden="true">
          {baseline != null && (
            <line x1={L} x2={W - R} y1={y(baseline)} y2={y(baseline)} stroke="var(--muted)" strokeDasharray="3 3" />
          )}
          <path d={path(data, x, y)} fill="none" stroke={color} strokeWidth="1.6" />
          <text x={W - R + 6} y={y(hi) + 4} className="axis">{fmt(hi)}</text>
          <text x={W - R + 6} y={y(lo) + 4} className="axis">{fmt(lo)}</text>
        </svg>
      )}
    </div>
  )
}

/** 심리 지수(구간 배경) + 코스피 이중 축 차트 */
export function HistoryChart({ dates, score, kospi }) {
  const [ref, width] = useWidth()
  const W = width || 600, H = 280, L = 34, R = 56, T = 10, B = 26
  const x = scale(0, dates.length - 1, L, W - R)
  const yS = scale(0, 100, H - B, T)
  const [klo, khi] = extent(kospi)
  const yK = scale(klo * 0.98, khi * 1.02, H - B, T)
  const byMonth = dates.length < 400
  const key = (d) => (byMonth ? d.slice(0, 7) : d.slice(0, 4))
  const label = (d) => (byMonth ? `${+d.slice(5, 7)}월` : d.slice(0, 4))
  const ticks = dates.map((d, i) => [d, i])
    .filter(([d], i) => i > 0 && key(d) !== key(dates[i - 1]))
    .filter((_, i, arr) => arr.length <= 12 || i % 2 === 0)
  return (
    <div ref={ref} className="chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label="심리 지수와 코스피 추이">
          {BANDS.map((b) => (
            <rect key={b.name} x={L} width={W - L - R} y={yS(b.to)} height={yS(b.from) - yS(b.to)} fill={b.color} opacity="0.09" />
          ))}
          {[0, 20, 40, 60, 80, 100].map((v) => (
            <text key={v} x={L - 6} y={yS(v) + 4} className="axis" textAnchor="end">{v}</text>
          ))}
          {[0, 0.5, 1].map((t) => {
            const v = klo + (khi - klo) * t
            return <text key={t} x={W - R + 6} y={yK(v) + 4} className="axis">{num(v)}</text>
          })}
          {ticks.map(([d, i]) => (
            <text key={d} x={x(i)} y={H - 8} className="axis" textAnchor="middle">{label(d)}</text>
          ))}
          <path d={path(kospi, x, yK)} fill="none" stroke="var(--muted)" strokeWidth="1.2" opacity="0.8" />
          <path d={path(score, x, yS)} fill="none" stroke="var(--accent)" strokeWidth="1.6" />
        </svg>
      )}
    </div>
  )
}

/** 종가 + 이동평균 */
export function PriceChart({ dates, series }) {
  const [ref, width] = useWidth()
  const W = width || 600, H = 260, L = 8, R = 70, T = 10, B = 24
  const all = series.flatMap((s) => s.data)
  const [lo, hi] = extent(all)
  const x = scale(0, dates.length - 1, L, W - R), y = scale(lo, hi, H - B, T)
  const months = dates.map((d, i) => [d, i]).filter(([d], i) => i > 0 && d.slice(5, 7) !== dates[i - 1].slice(5, 7))
  return (
    <div ref={ref} className="chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label="주가 차트">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const v = lo + (hi - lo) * t
            return (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" />
                <text x={W - R + 6} y={y(v) + 4} className="axis">{num(v)}</text>
              </g>
            )
          })}
          {months.filter((_, i) => i % 2 === 0).map(([d, i]) => (
            <text key={d} x={x(i)} y={H - 6} className="axis" textAnchor="middle">{d.slice(2, 7).replace('-', '.')}</text>
          ))}
          {series.map((s) => (
            <path key={s.name} d={path(s.data, x, y)} fill="none" stroke={s.color} strokeWidth={s.width ?? 1.2} />
          ))}
        </svg>
      )}
    </div>
  )
}

/** 과거 유사 국면 이후 60일 경로 */
export function AnalogChart({ items }) {
  const [ref, width] = useWidth()
  const W = width || 600, H = 220, L = 40, R = 10, T = 10, B = 24
  const n = Math.max(...items.map((a) => a.path.length))
  const [lo, hi] = extent(items.flatMap((a) => a.path))
  const x = scale(0, n - 1, L, W - R), y = scale(Math.min(lo, 95), Math.max(hi, 105), H - B, T)
  return (
    <div ref={ref} className="chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label="유사 국면 이후 코스피 경로">
          <line x1={L} x2={W - R} y1={y(100)} y2={y(100)} stroke="var(--muted)" strokeDasharray="3 3" />
          {[lo, 100, hi].map((v) => (
            <text key={v} x={L - 6} y={y(v) + 4} className="axis" textAnchor="end">{(v - 100).toFixed(0)}%</text>
          ))}
          {[0, 20, 40, 60].map((d) => (
            <text key={d} x={x(d)} y={H - 6} className="axis" textAnchor="middle">+{d}일</text>
          ))}
          {items.map((a) => (
            <path key={a.date} d={path(a.path, x, y)} fill="none" strokeWidth="1.3"
              stroke={a.path[a.path.length - 1] >= 100 ? 'var(--up)' : 'var(--down)'} opacity="0.55" />
          ))}
        </svg>
      )}
    </div>
  )
}

const MA_COLORS = { 5: 'var(--greed-1)', 20: 'var(--up)', 60: 'var(--fear-1)', 120: '#8b5cf6' }

/** 일봉 캔들 + 이동평균 + 거래량. 상승 빨강, 하락 파랑(국내 관례) */
export function CandleChart({ dates, ohlc, ma, days = 120 }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null)
  const n = Math.min(days, dates.length)
  const s = dates.length - n
  const slice = (a) => a.slice(s)
  const d = slice(dates), o = slice(ohlc.open), h = slice(ohlc.high), l = slice(ohlc.low), c = slice(ohlc.close), v = slice(ohlc.volume)
  const mas = Object.fromEntries(Object.entries(ma).map(([k, a]) => [k, slice(a)]))
  const W = width || 600, H = 300, VH = 70, L = 4, R = 72, T = 10, GAP = 18
  const all = [...h, ...l, ...Object.values(mas).flat()].filter((x) => x != null && x > 0)
  const lo = Math.min(...all), hi = Math.max(...all)
  const step = (W - L - R) / n
  const x = (i) => L + step * (i + 0.5)
  const y = scale(lo, hi, H - 4, T)
  const vmax = Math.max(...v) || 1
  const vy = (val) => H + GAP + VH - (val / vmax) * VH
  const bw = Math.max(1, step * 0.65)
  const ticks = d.map((dd, i) => [dd, i]).filter(([dd], i) => i > 0 && dd.slice(5, 7) !== d[i - 1].slice(5, 7))
  const hiI = h.indexOf(Math.max(...h)), loI = l.indexOf(Math.min(...l.filter((z) => z > 0)))
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const i = Math.floor((e.clientX - rect.left - L) / step)
    setHover(i >= 0 && i < n ? i : null)
  }
  const hv = hover ?? n - 1
  return (
    <div ref={ref} className="chart candle">
      <div className="candle-info">
        <span>{d[hv]}</span>
        <span>시 {num(o[hv])}</span><span>고 <em className="up">{num(h[hv])}</em></span>
        <span>저 <em className="down">{num(l[hv])}</em></span><span>종 <b>{num(c[hv])}</b></span>
        <span>거래량 {num(v[hv])}</span>
      </div>
      {width > 0 && (
        <svg width={W} height={H + GAP + VH + 18} onMouseMove={onMove} onMouseLeave={() => setHover(null)}
          role="img" aria-label="일봉 차트">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const val = lo + (hi - lo) * t
            return (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(val)} y2={y(val)} stroke="var(--line)" />
                <text x={W - R + 6} y={y(val) + 4} className="axis">{num(val)}</text>
              </g>
            )
          })}
          {d.map((_, i) => {
            const up = c[i] >= o[i]
            const col = up ? 'var(--up)' : 'var(--down)'
            const top = y(Math.max(o[i], c[i])), bot = y(Math.min(o[i], c[i]))
            return (
              <g key={i}>
                <line x1={x(i)} x2={x(i)} y1={y(h[i])} y2={y(l[i])} stroke={col} />
                <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} fill={col} />
                <rect x={x(i) - bw / 2} y={vy(v[i])} width={bw} height={H + GAP + VH - vy(v[i])} fill={col} opacity="0.55" />
              </g>
            )
          })}
          {Object.entries(mas).map(([k, a]) => (
            <path key={k} d={path(a, x, y)} fill="none" stroke={MA_COLORS[k]} strokeWidth="1.2" />
          ))}
          <text x={x(hiI)} y={y(h[hiI]) - 4} className="axis mark up" textAnchor="middle">최고 {num(h[hiI])}</text>
          <text x={x(loI)} y={y(l[loI]) + 13} className="axis mark down" textAnchor="middle">최저 {num(l[loI])}</text>
          <line x1={L} x2={W - R} y1={y(c[n - 1])} y2={y(c[n - 1])} stroke="var(--muted)" strokeDasharray="2 3" />
          <rect x={W - R + 2} y={y(c[n - 1]) - 9} width={R - 4} height={18} rx="4"
            fill={c[n - 1] >= o[n - 1] ? 'var(--up)' : 'var(--down)'} />
          <text x={W - R + 6} y={y(c[n - 1]) + 4} className="axis now">{num(c[n - 1])}</text>
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H + GAP + VH} stroke="var(--muted)" strokeDasharray="3 3" />}
          <text x={L} y={H + GAP - 4} className="axis">거래량</text>
          {ticks.map(([dd, i]) => (
            <text key={dd} x={x(i)} y={H + GAP + VH + 14} className="axis" textAnchor="middle">{+dd.slice(5, 7)}월</text>
          ))}
        </svg>
      )}
    </div>
  )
}
