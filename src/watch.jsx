import { useEffect, useRef, useState } from 'react'
import { Modal, useAuth } from './auth.jsx'
import { num, pct, tone } from './lib.js'

const md = (iso) => (iso ? `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일` : '')

/** 종목 이름 옆 ☆ / ★ (관심종목 담기·빼기) */
export function StarButton({ code }) {
  const a = useAuth()
  const on = Boolean(a.watchOf(code))
  const [busy, setBusy] = useState(false)
  const click = async () => {
    setBusy(true)
    try { if (on) await a.unwatch(code); else await a.setWatch(code) } catch { /* 다음에 다시 */ } finally { setBusy(false) }
  }
  return (
    <button className={`star ${on ? 'on' : ''}`} onClick={click} disabled={busy}
      aria-pressed={on} title={on ? '관심종목에서 빼기' : '관심종목에 담기'} aria-label={on ? '관심종목에서 빼기' : '관심종목에 담기'}>
      {on ? '★' : '☆'}
    </button>
  )
}

/** 관심종목이면 🔔 버튼: 가격 알림·배당 알림 설정 */
export function AlertButton({ code, name, price }) {
  const a = useAuth()
  const w = a.watchOf(code)
  const [open, setOpen] = useState(false)
  if (!w) return null
  const has = w.above || w.below
  return (
    <>
      <button className={`bell ${has ? 'on' : ''}`} onClick={() => setOpen(true)} title="가격·배당 알림 설정">
        🔔 {has ? '알림 켜짐' : '알림'}
      </button>
      {open && <AlertModal w={w} name={name} price={price} onClose={() => setOpen(false)} />}
    </>
  )
}

function AlertModal({ w, name, price, onClose }) {
  const a = useAuth()
  const [above, setAbove] = useState(w.above ?? '')
  const [below, setBelow] = useState(w.below ?? '')
  const [div, setDiv] = useState(w.div_alert)
  const [err, setErr] = useState(null)
  const perm = typeof Notification === 'undefined' ? 'none' : Notification.permission
  const save = async (e) => {
    e.preventDefault()
    setErr(null)
    try {
      await a.setWatch(w.code, { above: above ? Number(above) : null, below: below ? Number(below) : null, div_alert: div })
      if (perm === 'default') await Notification.requestPermission().catch(() => {})
      onClose()
    } catch (x) { setErr(x.message) }
  }
  const nudge = (set, k) => price && set(String(Math.round(price * k)))
  return (
    <Modal title={`${name} 알림`} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <p className="note">지금 가격 <b>{num(price)}원</b>. 조건에 닿으면 한 번 알려 드리고 그 조건은 꺼져요.</p>
        <label>이 가격 이상이 되면
          <span className="row-in">
            <input type="number" min="1" inputMode="numeric" value={above} onChange={(e) => setAbove(e.target.value)} placeholder="비워 두면 안 함" />
            <button type="button" className="btn sm" onClick={() => nudge(setAbove, 1.05)}>+5%</button>
            <button type="button" className="btn sm" onClick={() => nudge(setAbove, 1.1)}>+10%</button>
          </span>
        </label>
        <label>이 가격 이하가 되면
          <span className="row-in">
            <input type="number" min="1" inputMode="numeric" value={below} onChange={(e) => setBelow(e.target.value)} placeholder="비워 두면 안 함" />
            <button type="button" className="btn sm" onClick={() => nudge(setBelow, 0.95)}>−5%</button>
            <button type="button" className="btn sm" onClick={() => nudge(setBelow, 0.9)}>−10%</button>
          </span>
        </label>
        <label className="check"><input type="checkbox" checked={div} onChange={(e) => setDiv(e.target.checked)} /> 배당기준일 3일 전에 알려 주기</label>
        {perm === 'denied' && <p className="note">브라우저 알림이 막혀 있어 이 화면 안에서만 알려 드려요.</p>}
        {perm === 'default' && <p className="note">저장하면 브라우저 알림 허용을 물어봐요. 허용하지 않아도 화면 안에서 알려 드려요.</p>}
        <p className="note">이 사이트를 열어 둔 동안 20초마다 확인해요.</p>
        {err && <p className="form-err">{err}</p>}
        <button className="btn primary">저장</button>
      </form>
    </Modal>
  )
}

// 배당 알림은 하루 한 번만 (브라우저 저장소를 못 쓰면 이번 방문 동안만 기억)
const seen = new Set()
const once = (key) => {
  if (seen.has(key)) return false
  seen.add(key)
  try {
    if (localStorage.getItem(key)) return false
    localStorage.setItem(key, '1')
  } catch { /* 저장소를 못 쓰면 메모리만 */ }
  return true
}

/** 관심종목 시세 (20초마다). 알림 확인과 홈 카드가 같이 쓴다 */
export function useWatchQuotes(ms = 20000) {
  const a = useAuth()
  const codes = a.watch.map((w) => w.code).join(',')
  const [data, setData] = useState(null)
  useEffect(() => {
    if (!codes) return
    let alive = true
    const load = () => fetch(`/api/quotes?codes=${codes}`).then((r) => r.json())
      .then((d) => alive && setData({ codes, ...d })).catch(() => {})
    load()
    const t = setInterval(load, ms)
    return () => { alive = false; clearInterval(t) }
  }, [codes, ms])
  return codes && data?.codes === codes ? data : null
}

/** 화면 오른쪽 아래 알림. 조건에 닿으면 브라우저 알림도 보낸다 */
export function WatchAlerts({ onStock }) {
  const a = useAuth()
  const q = useWatchQuotes()
  const [toasts, setToasts] = useState([])
  const busy = useRef(new Set())

  useEffect(() => {
    if (!q) return
    const fire = (code, title, body) => {
      setToasts((t) => [...t.slice(-3), { id: `${code}-${Date.now()}`, code, title, body }])
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification(title, { body, tag: code }) } catch { /* 일부 브라우저는 페이지에서 못 띄움 */ }
      }
    }
    for (const x of q.items) {
      const w = a.watchOf(x.code)
      if (!w || x.price == null || busy.current.has(x.code)) continue
      const hitUp = w.above && x.price >= w.above
      const hitDown = w.below && x.price <= w.below
      if (hitUp || hitDown) {
        fire(x.code, `${x.name} ${num(x.price)}원`,
          hitUp ? `정해 둔 ${num(w.above)}원 이상이 됐어요 (${pct(x.change_pct)})` : `정해 둔 ${num(w.below)}원 이하가 됐어요 (${pct(x.change_pct)})`)
        // 울린 조건은 끈다 (계속 울리지 않게)
        busy.current.add(x.code)
        a.setWatch(x.code, { above: hitUp ? null : w.above, below: hitDown ? null : w.below, div_alert: w.div_alert })
          .finally(() => busy.current.delete(x.code))
      }
      const d = x.div
      if (w.div_alert && d && d.d_day >= 0 && d.d_day <= 3 && once(`div-alert:${x.code}:${d.record}:${new Date().toDateString()}`)) {
        fire(x.code, `${x.name} 배당기준일 ${d.d_day === 0 ? '오늘' : `D-${d.d_day}`}`,
          `기준일 ${md(d.record)}${d.confirmed ? '' : '(예상)'} · 배당을 받으려면 ${md(d.last_buy)}까지 사 둔 주식이어야 해요`)
      }
    }
  }, [q, a])

  if (!toasts.length) return null
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <button className="toast-body" onClick={() => { onStock(t.code); setToasts((s) => s.filter((x) => x.id !== t.id)) }}>
            <b>🔔 {t.title}</b>
            <span>{t.body}</span>
          </button>
          <button className="x" onClick={() => setToasts((s) => s.filter((x) => x.id !== t.id))} aria-label="닫기">×</button>
        </div>
      ))}
    </div>
  )
}

/** 홈: 내 관심종목 (로그인했고 하나 이상 담았을 때) */
export function WatchCard({ onStock }) {
  const a = useAuth()
  const q = useWatchQuotes()
  if (!a.user) return null
  return (
    <section className="card watch-card">
      <h2>내 관심종목 <small className="muted">{q ? (q.items.some((x) => x.open) ? `실시간 ${q.time.slice(0, 5)}` : '마감 가격') : ''}</small></h2>
      {!a.watch.length && <p className="note">종목 화면에서 이름 옆 ☆를 누르면 여기 모여요.</p>}
      {a.watch.length > 0 && (
        <ul className="watch-rows">
          {(q?.items ?? []).map((x) => {
            const w = a.watchOf(x.code)
            return (
              <li key={x.code}>
                <button onClick={() => onStock(x.code)}>
                  <b>{x.name}</b>
                  {x.div && x.div.d_day >= 0 && x.div.d_day <= 14 && <small className="up">배당 D-{x.div.d_day}</small>}
                  {(w?.above || w?.below) && <small className="muted">🔔</small>}
                  <span className="wr-price">{num(x.price)}</span>
                  <span className={`wr-chg ${tone(x.change_pct)}`}>{pct(x.change_pct)}</span>
                </button>
              </li>
            )
          })}
          {!q && <li className="muted">불러오는 중…</li>}
        </ul>
      )}
    </section>
  )
}
