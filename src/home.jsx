import { useEffect, useState } from 'react'
import { pct, tone } from './lib.js'

/** 넓은 화면(1400px 이상)이면 true — 홈을 증권사 HTS처럼 3단(가운데 시장 정보 + 오른쪽 고정 사이드바)으로 */
export function useWide(min = 1400) {
  const q = `(min-width: ${min}px)`
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [q])
  return wide
}

/** 주기적으로 다시 받기 */
function usePoll(path, ms) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () => fetch(path).then((r) => (r.ok ? r.json() : null)).then((d) => alive && d && setData(d)).catch(() => {})
    load()
    const t = setInterval(load, ms)
    return () => { alive = false; clearInterval(t) }
  }, [path, ms])
  return data
}

// ---------------------------------------------------------------- 종목 히트맵

/** 정사각형에 가깝게 나누는 트리맵(squarified). items: [{v}] 큰 순 → [{x,y,w,h}] (0~W, 0~H) */
function squarify(items, W, H) {
  const total = items.reduce((s, i) => s + i.v, 0)
  const areas = items.map((i) => (i.v / total) * W * H)
  const out = []
  let x = 0, y = 0, w = W, h = H, row = []
  const worst = (r, side) => {
    if (!r.length) return Infinity
    const s = r.reduce((a, b) => a + b, 0)
    return Math.max((side * side * Math.max(...r)) / (s * s), (s * s) / (side * side * Math.min(...r)))
  }
  const place = (r) => {
    const s = r.reduce((a, b) => a + b, 0)
    if (w >= h) {
      const cw = s / h
      let yy = y
      for (const a of r) { out.push({ x, y: yy, w: cw, h: a / cw }); yy += a / cw }
      x += cw; w -= cw
    } else {
      const rh = s / w
      let xx = x
      for (const a of r) { out.push({ x: xx, y, w: a / rh, h: rh }); xx += a / rh }
      y += rh; h -= rh
    }
  }
  for (const a of areas) {
    const side = Math.min(w, h)
    if (worst([...row, a], side) <= worst(row, side)) row.push(a)
    else { place(row); row = [a] }
  }
  if (row.length) place(row)
  return out
}

const heatColor = (v) => {
  if (v == null || v === 0) return 'var(--neutral)'
  const a = Math.min(1, Math.abs(v) / 5) // ±5%에서 가장 진하게
  return `color-mix(in srgb, ${v > 0 ? 'var(--up)' : 'var(--down)'} ${Math.round(35 + a * 60)}%, var(--panel))`
}

/** 시가총액 상위 40종목: 네모 크기 = 시가총액(완만하게), 색 = 오늘 등락. 누르면 종목으로 */
export function HeatmapCard({ onStock }) {
  const d = usePoll('/api/board?sort=marcap&limit=40', 30000)
  const [hover, setHover] = useState(null)
  const roomy = useWide(760) // 휴대폰에서는 15종목만 (이름이 읽히게)
  const n = roomy ? 40 : 15
  const rows = d?.rows?.filter((r) => r.marcap > 0).slice(0, n) ?? []
  // 1위(삼성전자)가 화면을 다 차지하지 않게 시가총액의 0.6제곱으로 크기를 정한다
  const W = 220, H = 100
  const rects = rows.length ? squarify(rows.map((r) => ({ v: Math.pow(r.marcap, 0.6) })), W, H) : []
  const up = rows.filter((r) => r.change_pct > 0).length
  return (
    <section className="card heatmap-card">
      <h2>
        종목 히트맵
        <small className="muted">시가총액 상위 {n}종목 · 오른 {up} · 내린 {rows.filter((r) => r.change_pct < 0).length}{d?.updated ? ` · ${d.updated.slice(0, 5)}` : ''}</small>
      </h2>
      <div className="heatmap" role="list">
        {rects.map((q, i) => {
          const r = rows[i]
          const big = q.w * q.h > 260
          return (
            <button key={r.code} role="listitem" className={`hm ${hover === r.code ? 'on' : ''}`}
              style={{ left: `${(q.x / W) * 100}%`, top: `${(q.y / H) * 100}%`, width: `${(q.w / W) * 100}%`, height: `${(q.h / H) * 100}%`, background: heatColor(r.change_pct) }}
              onClick={() => onStock(r.code)} onMouseEnter={() => setHover(r.code)} onMouseLeave={() => setHover(null)}
              title={`${r.name} ${pct(r.change_pct)}`}>
              <b className={big ? 'lg' : ''}>{r.name}</b>
              <span>{pct(r.change_pct)}</span>
            </button>
          )
        })}
        {!rows.length && <div className="state">불러오는 중…</div>}
      </div>
      <small className="muted">네모 크기는 시가총액(큰 회사가 화면을 다 덮지 않게 완만하게 줄임), 색은 오늘 등락(±5%에서 가장 진함). 누르면 종목 화면으로 가요.</small>
    </section>
  )
}

// ---------------------------------------------------------------- 지금 뜨는 채팅방

/** 최근 1시간 글 수·보는 사람이 많은 주주 채팅방. 누르면 그 종목 채팅으로 */
export function HotRoomsCard({ onRoom }) {
  const d = usePoll('/api/chatrooms/hot?limit=6', 20000)
  const items = d?.items ?? []
  return (
    <section className="card hot-rooms">
      <h2>지금 뜨는 채팅방 <small className="muted">최근 1시간</small></h2>
      {!items.length && <p className="note">아직 대화가 없어요. 종목 화면의 실시간 채팅에서 첫 이야기를 시작해 보세요.</p>}
      <ol>
        {items.map((x, i) => (
          <li key={x.code}>
            <button onClick={() => onRoom(x.code)}>
              <span className={`rk ${i < 3 ? 'hot' : ''}`}>{i + 1}</span>
              <b>{x.name}</b>
              <em className={tone(x.change_pct)}>{pct(x.change_pct)}</em>
              <small className="muted">{x.viewers ? `${x.viewers}명 보는 중 · ` : ''}분당 {x.per_min}개</small>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
