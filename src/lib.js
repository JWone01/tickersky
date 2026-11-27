import { useEffect, useRef, useState } from 'react'

export function useApi(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  useEffect(() => {
    if (!path) return
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    fetch(path)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState({ data: null, error, loading: false }))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps])
  return state
}

export function useWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

const nf0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const num = (v, d = 0) => (v == null ? '–' : d ? nf2.format(v) : nf0.format(v))
// 반올림해서 0이 되면 부호를 떼어 '-0.0%'가 나오지 않게 한다
export const pct = (v, d = 2) => {
  if (v == null) return '–'
  const x = Number(v.toFixed(d)) || 0
  return `${x > 0 ? '+' : ''}${x.toFixed(d)}%`
}
export const tone = (v) => (v == null || v === 0 ? 'flat' : v > 0 ? 'up' : 'down')

export const BANDS = [
  { from: 0, to: 20, name: '극단적 공포', color: 'var(--fear-2)' },
  { from: 20, to: 40, name: '공포', color: 'var(--fear-1)' },
  { from: 40, to: 60, name: '중립', color: 'var(--neutral)' },
  { from: 60, to: 80, name: '탐욕', color: 'var(--greed-1)' },
  { from: 80, to: 100, name: '극단적 탐욕', color: 'var(--greed-2)' },
]

export const bandOf = (score) => BANDS.find((b) => score < b.to) ?? BANDS[BANDS.length - 1]

export const SIGNAL_CLASS = {
  '강한 상승세': 'sig-strong-up',
  상승세: 'sig-up',
  횡보: 'sig-flat',
  약세: 'sig-down',
  '강한 약세': 'sig-strong-down',
}

// ---------------------------------------------------------------- 움직임
// 참고 영상에서 잰 값: 막대가 0→목표까지 약 1.0초, 처음 빠르고 끝에서 느려지는 감속(지수형)
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))

/** 숫자를 이전 값(처음엔 0)에서 목표 값까지 부드럽게 바꾼다. */
export function useCountUp(target, ms = 1000) {
  const [v, setV] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    if (target == null || reduceMotion()) return
    const a = from.current, start = performance.now()
    let raf
    const tick = (now) => {
      const t = Math.min(1, (now - start) / ms)
      const x = a + (target - a) * easeOutExpo(t)
      from.current = x
      setV(x)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return reduceMotion() ? (target ?? 0) : v
}

/** 처음 그려진 직후 true. 막대를 0에서 자라나게 할 때 쓴다. */
export function useReady() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const raf = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(raf)
  }, [])
  return ready
}

// ---------------------------------------------------------------- 실시간

/** 실시간 지수와 장중 분위기 점수. ms마다 다시 받는다. */
export function useLiveMarket(ms = 5000) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () => fetch('/api/live/market').then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d && setData(d)).catch(() => {})
    load()
    const t = setInterval(load, ms)
    return () => { alive = false; clearInterval(t) }
  }, [ms])
  return data
}

const wsUrl = (path) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`

/**
 * 종목 하나의 실시간 연결: 1초 시세 + 주주 채팅.
 * authKey가 바뀌면(로그인·로그아웃) 다시 연결해 쿠키를 새로 보낸다.
 */
export function useLiveStock(code, authKey) {
  const [quote, setQuote] = useState(null)
  const [ticks, setTicks] = useState([]) // [{ts, price, volume}] 최대 600개(10분)
  const [messages, setMessages] = useState([])
  const [info, setInfo] = useState({ viewers: 0, me: null, source: null, connected: false, demo: false })
  const [error, setError] = useState(null)
  const [activity, setActivity] = useState(() => Array(60).fill(0)) // 최근 60초, 초마다 글 수
  const [historyKey, setHistoryKey] = useState(0)
  const wsRef = useRef(null)
  const arrivals = useRef([])
  // 종목이 바뀌면 이전 종목의 시세·채팅을 비운다 (렌더 중 초기화: React 권장 방식)
  const [prevCode, setPrevCode] = useState(code)
  if (code !== prevCode) {
    setPrevCode(code); setQuote(null); setTicks([]); setMessages([])
  }

  useEffect(() => {
    if (!code) return
    let alive = true
    fetch(`/api/chat/${code}?limit=120`).then((r) => r.json()).then((d) => alive && setMessages(d.messages)).catch(() => {})
    return () => { alive = false }
  }, [code, historyKey])

  // 채팅 속도: 1초마다 최근 60초를 초 단위로 센다
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now()
      arrivals.current = arrivals.current.filter((x) => now - x < 60000)
      const bins = Array(60).fill(0)
      for (const x of arrivals.current) bins[59 - Math.floor((now - x) / 1000)]++
      setActivity(bins)
    }, 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!code) return
    let ws, retry, closed = false
    const connect = () => {
      ws = new WebSocket(wsUrl(`/api/ws/stock/${code}`))
      wsRef.current = ws
      ws.onopen = () => setInfo((i) => ({ ...i, connected: true }))
      ws.onclose = () => {
        setInfo((i) => ({ ...i, connected: false }))
        if (!closed) retry = setTimeout(connect, 3000)
      }
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data)
        if (m.type === 'hello') {
          setInfo({ viewers: m.viewers, me: m.me, source: m.source, connected: true, demo: m.demo })
          if (m.quote) setQuote(m.quote)
        } else if (m.type === 'viewers') {
          setInfo((i) => ({ ...i, viewers: m.viewers }))
        } else if (m.type === 'quote') {
          setQuote(m)
          setTicks((t) => (t.length && t[t.length - 1].ts === m.ts ? t : [...t.slice(-599), { ts: m.ts, price: m.price, volume: m.volume }]))
        } else if (m.type === 'chat') {
          arrivals.current.push(Date.now())
          setMessages((ms) => [...ms.slice(-299), m])
        } else if (m.type === 'hide') {
          setMessages((ms) => ms.filter((x) => x.id !== m.id))
        } else if (m.type === 'reload') {
          setHistoryKey((k) => k + 1)
        } else if (m.type === 'demo') {
          setInfo((i) => ({ ...i, demo: m.on }))
        } else if (m.type === 'error') {
          setError(m.text)
          setTimeout(() => setError(null), 3500)
        }
      }
    }
    connect()
    return () => { closed = true; clearTimeout(retry); ws?.close() }
  }, [code, authKey])

  const send = (text) => {
    const ws = wsRef.current
    if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'chat', text }))
  }
  return { quote, ticks, messages, info, error, send, activity }
}

/** 1분마다 다시 받는 주소 */
export function usePolling(path, ms = 60000) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
  return useApi(path, [tick])
}
