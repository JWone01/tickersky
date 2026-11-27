/** 여러 화면이 같이 쓰는 작은 부품: 불러오기 상태, 카운트업 숫자, 막대, 등급 배지, 등락 표시 (App.jsx에서 나눔) */
import { useState } from 'react'
import { num, pct, tone, useCountUp, useReady } from './lib.js'
import { GRADE_COLOR, arrow } from './format.js'

export function Loading({ state, children }) {
  if (state.loading && !state.data) return <div className="state">불러오는 중…</div>
  if (state.error) return <div className="state err">정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</div>
  return children(state.data)
}

/** 숫자를 카운트업으로 보여준다 */
export function CountNum({ value, digits = 0 }) {
  const v = useCountUp(value)
  return <>{num(digits ? Number(v.toFixed(digits)) : Math.round(v), digits)}</>
}

/** 비율 막대: 구간마다 색, 마우스를 올리면 툴팁. 처음엔 0에서 자라난다 */
export function StackBar({ parts, total, hover, setHover, unit = '' }) {
  const ready = useReady()
  return (
    <div className="stackbar" onMouseLeave={() => setHover(null)}>
      {parts.map((p) => {
        const w = total ? (p.value / total) * 100 : 0
        return (
          <span
            key={p.key}
            className={`seg-part ${hover && hover !== p.key ? 'dim' : ''}`}
            style={{ width: `${ready ? w : 0}%`, background: p.color }}
            onMouseEnter={() => setHover(p.key)}
          >
            {hover === p.key && (
              <span className="tip">
                <i style={{ background: p.color }} />{p.label}
                <b>{num(p.value)}{unit} · {Math.round(w)}%</b>
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

/** 일별 막대: 높이 = 값(0~100), 마우스를 올리면 그날 값. 처음엔 아래에서 자라난다 */
export function DayBars({ dates, values, format }) {
  const ready = useReady()
  const [hover, setHover] = useState(null)
  const max = 100
  return (
    <div className="daybars" onMouseLeave={() => setHover(null)}>
      {values.map((v, i) => (
        <span
          key={dates[i]}
          className={`daybar ${hover === i ? 'on' : ''} ${i === values.length - 1 ? 'today' : ''}`}
          style={{ height: `${ready ? Math.max(4, (v / max) * 100) : 0}%`, transitionDelay: `${i * 12}ms` }}
          onMouseEnter={() => setHover(i)}
        >
          {hover === i && <span className="tip up-tip">{format(dates[i], v)}</span>}
        </span>
      ))}
    </div>
  )
}

export function Grade({ g, size = '' }) {
  if (!g) return null
  return <span className={`grade ${size}`} style={{ background: GRADE_COLOR[g] }}>{g}</span>
}

export function Change({ change, pctv }) {
  return (
    <span className={tone(pctv)}>
      {arrow(pctv)} {change != null ? num(Math.abs(change)) : ''} ({pct(pctv)})
    </span>
  )
}

