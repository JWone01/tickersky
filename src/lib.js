import { useEffect, useRef, useState } from 'react'

export function useApi(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  useEffect(() => {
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
export const pct = (v, d = 2) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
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
