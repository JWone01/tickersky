import { useEffect, useMemo, useState } from 'react'
import { num, pct, tone } from './lib.js'
import { ProChart, groupDays } from './prochart.jsx'

/** 주기적으로 다시 받기 */
function usePoll(path, ms) {
  const [state, setState] = useState({ path: null, data: null })
  useEffect(() => {
    if (!path) return
    let alive = true
    const load = () => fetch(path).then((r) => (r.ok ? r.json() : null)).then((d) => alive && d && setState({ path, data: d })).catch(() => {})
    load()
    const t = setInterval(load, ms)
    return () => { alive = false; clearInterval(t) }
  }, [path, ms])
  return state.path === path ? state.data : null
}

const STEPS = [['1', '1분'], ['5', '5분'], ['10', '10분'], ['30', '30분'], ['60', '1시간'], ['day', '일'], ['week', '주'], ['month', '월']]
const INITIAL = { day: 180, week: 104, month: 120 }
const LABEL = { USD: '달러', JPY: '엔', EUR: '유로', CNY: '위안' }

/** 환율 화면: 왼쪽 상세(지금 고시 값·차트), 오른쪽 통화 목록. 종목 화면처럼 */
export function FxPage({ code, setCode }) {
  const key = code ?? 'USD'
  const [step, setStep] = useState('5')
  const minute = !['day', 'week', 'month'].includes(step)
  const d = usePoll(`/api/fx/${key}?k=${minute ? step : 1}`, 30000)
  const list = usePoll('/api/fx-live', 10000)
  const now = list?.items?.find((x) => x.key === key) ?? d?.live
  const bars = useMemo(() => {
    if (!d) return null
    if (minute) return d.intraday?.bars ?? []
    return step === 'day' ? d.daily : groupDays(d.daily, step)
  }, [d, step, minute])
  const intra = d?.intraday?.bars ?? []
  const dayHi = intra.length ? Math.max(...intra.map((b) => b.h)) : null
  const dayLo = intra.length ? Math.min(...intra.map((b) => b.l)) : null

  return (
    <div className="stocks fx-page">
      <section className="card detail-pane open">
        {!d && <div className="state">불러오는 중…</div>}
        {d && (
          <>
            <div className="sd-head">
              <div className="sd-title">
                <h2>{now?.name ?? key} <small>{now?.unit} · 원화 환율</small></h2>
                <div className="sd-price">
                  <strong key={now?.price} className={`${tone(now?.change_pct)} flash`}>{num(now?.price, 2)}원</strong>
                  {now?.change_pct != null && <span>어제보다 <span className={tone(now.change_pct)}>{now.change > 0 ? '▲' : now.change < 0 ? '▼' : ''} {num(Math.abs(now.change), 2)} ({pct(now.change_pct)})</span></span>}
                </div>
                <small className={`live ${now?.open ? 'on' : ''}`}><i />{now?.time ? `${now.time.slice(11)} 고시` : ''} · {now?.round ? `${now.round}회차 · ` : ''}{now?.source}</small>
              </div>
            </div>
            <dl className="sd-stats">
              <div><dt>오늘 시작</dt><dd>{num(intra[0]?.o, 2)}</dd></div>
              <div><dt>오늘 최고</dt><dd className="up">{num(dayHi, 2)}</dd></div>
              <div><dt>오늘 최저</dt><dd className="down">{num(dayLo, 2)}</dd></div>
              <div><dt>한 달</dt><dd className={tone(d.month_pct)}>{pct(d.month_pct)}</dd></div>
              <div><dt>1년</dt><dd className={tone(d.year_pct)}>{pct(d.year_pct)}</dd></div>
              <div><dt>1년 최고 / 최저</dt><dd>{num(d.high52, 0)} / {num(d.low52, 0)}</dd></div>
            </dl>
            <div className="chart-bar">
              <span className="seg">
                {STEPS.map(([v, l]) => <button key={v} className={step === v ? 'on' : ''} onClick={() => setStep(v)}>{l}</button>)}
              </span>
            </div>
            {bars?.length
              ? <ProChart key={`${key}-${step}`} bars={bars} initial={minute ? Math.min(bars.length, 240) : INITIAL[step]} showMa={!minute} />
              : <div className="state">{minute ? '오늘 고시 환율이 아직 없어요 (은행 고시는 오전 8시 30분쯤 시작)' : '자료가 없어요'}</div>}
            <p className="note">
              분 단위는 하나은행 고시 환율(약 1분 간격, 네이버 금융, 아래 막대는 거래량이 아니라 고시 횟수), 일·주·월은 Yahoo Finance 종가(봉의 시작 = 전날 종가)예요.
              환율이 오르면 원화가 약해졌다는 뜻이고, 외국인 투자자에게는 환율 손해가 생겨 한국 주식을 팔려는 쪽으로 기울 수 있어요.
            </p>
          </>
        )}
      </section>

      <section className="card list-pane fx-list">
        <h2>원화 환율 <small className="muted">10초마다</small></h2>
        <ul>
          {(list?.items ?? []).map((x) => (
            <li key={x.key}>
              <button className={x.key === key ? 'on' : ''} onClick={() => setCode(x.key)}>
                <span><b>{x.name}</b><small className="muted">{x.unit}</small></span>
                <span className="fx-l-price"><b>{num(x.price, 2)}</b><em className={tone(x.change_pct)}>{pct(x.change_pct)}</em></span>
              </button>
            </li>
          ))}
          {!list && <li className="state">불러오는 중…</li>}
        </ul>
        <p className="note">{LABEL[key]} 환율을 보고 있어요. 다른 통화를 누르면 바뀌어요.</p>
      </section>
    </div>
  )
}
