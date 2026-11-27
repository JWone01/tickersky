import { useEffect, useState } from 'react'
import { InvestTypePicker, useAuth } from './auth.jsx'
import { bandOf, num, pct, tone, useApi } from './lib.js'

const LEVEL_COLOR = { 높음: 'var(--fear-2)', 보통: 'var(--fear-1)', 낮음: 'var(--greed-1)' }
const BAR_COLORS = ['var(--accent)', 'var(--fear-1)', 'var(--greed-1)', 'var(--neutral)']

/** 보유 위험 데이터 (/api/me/risk). 보유 구성·투자 성향이 바뀌면 다시 받고, every(ms)를 주면 그 간격으로 시세를 새로 받는다 */
export function useRisk(every = 0) {
  const a = useAuth()
  const holdKey = a.holdings.map((h) => `${h.code}:${h.qty}:${h.avg_price}`).join(',')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!every || !a.user) return
    const t = setInterval(() => setTick((n) => n + 1), every)
    return () => clearInterval(t)
  }, [every, a.user])
  const res = useApi(a.user ? '/api/me/risk' : null, [holdKey, a.user?.invest_type, tick])
  return { ...res, holdKey }
}

/** 위험 요약: 시장 분위기 · 내 주식 쏠림 · 투자 성향 + 업종 막대 + 한 줄 설명 */
export function RiskSummary({ d, demo = false }) {
  const a = useAuth()
  const [err, setErr] = useState(null)
  const top = d.sectors[0]
  const parts = d.sectors.length > 4  // 큰 업종 3개 + 나머지
    ? [...d.sectors.slice(0, 3), { sector: '그 외', share: Math.round(d.sectors.slice(3).reduce((s, x) => s + x.share, 0) * 10) / 10 }]
    : d.sectors
  const pick = async (t) => {
    try { await a.setInvestType(t); setErr(null) } catch (x) { setErr(x.message) }
  }
  return (
    <div className="risk-summary">
      <dl className="risk-rows">
        <div>
          <dt>지금 시장 분위기</dt>
          <dd><span className="chip" style={{ background: bandOf(d.market.score).color }}>{d.market.band}</span></dd>
        </div>
        <div>
          <dt>내 주식 쏠림</dt>
          <dd>
            {d.level
              ? <><span className="chip" style={{ background: LEVEL_COLOR[d.level] }}>{d.level}</span>
                <span className="muted">{top.sector} {top.share}%</span></>
              : <span className="muted">보유 종목이 없어요</span>}
          </dd>
        </div>
        {!demo && (
          <div>
            <dt>내 투자 성향</dt>
            <dd><InvestTypePicker value={d.invest_type} onChange={pick} /></dd>
          </div>
        )}
      </dl>
      {d.level && (
        <>
          <div className="risk-bar" role="img" aria-label={parts.map((p) => `${p.sector} ${p.share}%`).join(', ')}>
            {parts.map((p, i) => <span key={p.sector} style={{ width: `${p.share}%`, background: BAR_COLORS[i] }} />)}
          </div>
          <ul className="risk-legend">
            {parts.map((p, i) => <li key={p.sector}><i style={{ background: BAR_COLORS[i] }} />{p.sector} {p.share}%</li>)}
          </ul>
          <p className="risk-msg">{d.message}</p>
        </>
      )}
      {d.warnings.map((w) => <p key={w} className="risk-warn">⚠ {w}</p>)}
      {!d.invest_type && !demo && <p className="note">투자 성향을 고르면 내 성향에 비해 위험한지도 알려 드려요.</p>}
      {err && <p className="form-err">{err}</p>}
    </div>
  )
}

/** 보유 합계: 평가금액·손익·오늘 손익 (보유 목록 rows에서 계산) */
export function totals(rows) {
  const value = rows.reduce((a, x) => a + x.value, 0)
  const cost = rows.reduce((a, x) => a + x.qty * x.avg, 0)
  // 오늘 손익 = 지금 평가금액 × 오늘 등락률 ÷ (1 + 오늘 등락률)
  const today = rows.reduce((a, x) => a + (x.today_pct != null ? (x.value * x.today_pct) / (100 + x.today_pct) : 0), 0)
  return { value, cost, profit: value - cost, ret: cost ? (value / cost - 1) * 100 : 0, today, todayPct: value - today ? (today / (value - today)) * 100 : 0 }
}

const won = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.round(Math.abs(v)))}원`

/** 홈: 요약형 카드. 자세한 표·분석은 '내 주식' 탭에서 */
export function RiskCard({ onMy }) {
  const a = useAuth()
  const { data: d, holdKey } = useRisk()
  if (!a.user || !d) return null
  const t = d.holdings?.length ? totals(d.holdings) : null
  return (
    <section className="card risk-card">
      <h2>내 주식 위험도 <small className="muted">보유 종목 기준</small>
        {onMy && <button className="btn link sm" onClick={onMy}>내 주식에서 자세히 →</button>}</h2>
      <RiskSummary d={d} />
      {t && (
        <button className="hold-strip" onClick={onMy} title="내 주식 탭으로">
          <span><small>평가금액</small><b>{num(Math.round(t.value))}원</b></span>
          <span><small>평가손익</small><b className={tone(t.profit)}>{won(t.profit)} ({pct(t.ret)})</b></span>
          <span><small>오늘</small><b className={tone(t.today)}>{won(t.today)}</b></span>
          <span><small>보유</small><b>{d.holdings.length}종목</b></span>
        </button>
      )}
      {d.holdings?.length > 0 && <AiComment holdKey={holdKey} />}
      {!d.level && <p className="note">내 주식 탭이나 종목 화면에서 보유 종목을 등록하면 업종 쏠림과 위험을 볼 수 있어요.</p>}
      <p className="note">투자 권유가 아니에요. 지금 상태를 알려 드리는 참고 정보예요.</p>
    </section>
  )
}

const pc = (v, d = 1) => (v == null ? '–' : `${(v * 100).toFixed(d)}%`)

/** 현대 포트폴리오 이론으로 본 내 주식: 위험 숫자 + 효율적 투자선 위 내 위치. 비중을 권하지 않는다 */
export function PortfolioView({ p }) {
  const m = p.metrics
  const items = [
    ['1년 변동 폭', pc(m.vol, 0), '연 변동성. 클수록 오르내림이 큼'],
    ['시장 따라 움직이는 정도', m.beta == null ? '–' : `${m.beta.toFixed(2)}배`, '베타. 코스피가 1% 움직일 때 내 주식이 움직인 정도'],
    ['최근 1년 최대 하락', pc(m.mdd_1y, 0), '최대 낙폭. 고점에서 가장 크게 빠졌던 폭'],
    ['하루 손실 가능 금액', m.var95_1d_won == null ? '–' : `${num(Math.round(m.var95_1d_won / 1e4))}만원`, `VaR 95%. 100일 중 95일은 하루 손실이 이보다 작았음 (${pc(m.var95_1d)})`],
    ['비중으로 본 분산', `${m.effective_n.toFixed(1)}종목`, `유효 종목 수(허핀달 지수). ${p.count}종목을 가졌지만 비중을 따지면 이만큼 나눈 효과`],
    ['따로 움직이는 종목 수', m.effective_bets == null ? '–' : `${m.effective_bets.toFixed(1)}개`, `실질 분산 종목 수. 함께 오르내리는 종목은 하나로 쳐서, 서로 따로 움직이는 종목 몇 개를 가진 효과인지`],
    ['분산으로 줄어든 위험', pc(m.diversification, 0), '종목별 위험을 단순히 더한 것보다 줄어든 비율'],
  ]
  return (
    <div className="pf">
      <h3>포트폴리오 분석 <small className="muted">현대 포트폴리오 이론(마코위츠) · 최근 {p.window_years}년 · {p.asof.slice(5).replace('-', '.')}까지</small></h3>
      <dl className="pf-grid">
        {items.map(([k, v, t]) => <div key={k} title={t}><dt>{k}</dt><dd>{v}</dd><small>{t}</small></div>)}
      </dl>
      <RiskShare p={p} />
      {p.frontier && <FrontierChart p={p} />}
      {p.replay && <ReplayChart r={p.replay} m={p.metrics} />}
      {p.frontier && (
        <p className="risk-msg">
          지금 조합의 위험은 같은 종목들로 만들 수 있는 가장 낮은 위험의 <b>{p.risk_vs_min.toFixed(1)}배</b>예요.
          {p.gap_at_same_risk != null && p.gap_at_same_risk > 0.005 &&
            <> 지난 {p.window_years}년 기준으로, 같은 위험의 가장 효율적인 조합보다 연 수익이 <b>{(p.gap_at_same_risk * 100).toFixed(1)}%p</b> 낮았어요.</>}
        </p>
      )}
      {p.groups?.length > 0 && (
        <p className="note">함께 움직인 묶음(최근 1년 상관계수 0.7 이상): {p.groups.map((g) => `${g.names.join('·')} ${(g.share * 100).toFixed(0)}%`).join(' / ')}</p>
      )}
      {p.excluded?.length > 0 && <p className="note">계산에서 뺀 종목: {p.excluded.map((x) => `${x.name}(${x.why})`).join(', ')}</p>}
      <p className="note">지난 {p.window_years}년 일별 등락률로 계산했고 앞으로도 같다는 보장은 없어요. 비중을 바꾸라는 뜻이 아니라, 지금 조합의 위치를 보여 드리는 참고 정보예요.</p>
    </div>
  )
}

/** 위험 기여도: 종목마다 비중(돈)과 위험(오르내림) 중 차지하는 몫을 나란히. 비중을 바꾸라는 뜻이 아니다 */
function RiskShare({ p }) {
  const top = p.metrics.top_risk
  const rows = [...p.stocks].sort((x, y) => y.risk_share - x.risk_share).slice(0, 8)
  if (!top || rows.length < 2) return null
  const max = Math.max(...rows.map((x) => Math.max(x.weight, x.risk_share)))
  return (
    <div className="risk-share">
      <h4>내 위험은 어디서 오나 <small className="muted">위험 기여도 · 비중(돈) vs 위험(오르내림)에서 차지하는 몫</small></h4>
      <p className="risk-msg">
        <b>{top.name}</b>은(는) 돈으로는 <b>{(top.weight * 100).toFixed(0)}%</b>지만, 내 주식이 오르내리는 폭의 <b>{(top.risk_share * 100).toFixed(0)}%</b>를 차지해요.
        {p.metrics.effective_bets != null && <> {p.count}종목을 가졌지만 함께 움직이는 종목을 하나로 치면 <b>{p.metrics.effective_bets.toFixed(1)}개</b>를 가진 효과예요.</>}
      </p>
      <ul className="rs-list">
        {rows.map((x) => (
          <li key={x.code}>
            <span className="rs-name">{x.name}</span>
            <span className="rs-bars">
              <i className="rs-w" style={{ width: `${(x.weight / max) * 100}%` }} title={`비중 ${(x.weight * 100).toFixed(1)}%`} />
              <i className="rs-r" style={{ width: `${(Math.max(x.risk_share, 0) / max) * 100}%` }} title={`위험 몫 ${(x.risk_share * 100).toFixed(1)}%`} />
            </span>
            <span className="rs-num">{(x.weight * 100).toFixed(0)}% → <b>{(x.risk_share * 100).toFixed(0)}%</b></span>
          </li>
        ))}
      </ul>
      <p className="note"><i className="rs-key rs-w" /> 비중 <i className="rs-key rs-r" /> 위험에서 차지하는 몫. 위험 몫은 종목의 오르내림 크기와 다른 종목과 함께 움직이는 정도로 정해져요(최근 {p.window_years}년). 음수면 다른 종목과 반대로 움직여 위험을 줄여 준 종목이에요.</p>
    </div>
  )
}

/** 종목 이름표: 비중 큰 종목부터 놓고, 이미 놓인 이름표와 겹치면 이름을 생략(점에 마우스를 올리면 보임) */
function placeLabels(stocks, X, Y, W, reserved = []) {
  const boxes = [...reserved]
  return [...stocks].sort((a, b) => b.weight - a.weight).map((s) => {
    const x = X(s.risk), y = Y(s.ret), w = s.name.length * 11 + 8
    const right = x > W * 0.78
    const x0 = right ? x - 6 - w : x + 6
    const box = [x0, y - 8, x0 + w, y + 6]
    const hit = boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])
    if (!hit) boxes.push(box)
    return { s, lx: right ? x - 6 : x + 6, anchor: right ? 'end' : 'start', show: !hit }
  })
}

/** 효율적 투자선: 가로 위험(연 변동성), 세로 기대수익(지난 연평균). 종목 점, 투자선, 내 위치 */
function FrontierChart({ p }) {
  const W = 560, H = 280, L = 46, R = 14, T = 30, B = 34
  const all = [...p.frontier, ...p.stocks, p.me]
  const xs = all.map((x) => x.risk), ys = all.map((x) => x.ret)
  const x0 = Math.max(0, Math.min(...xs) * 0.9), x1 = Math.max(...xs) * 1.05
  const yPad = (Math.max(...ys) - Math.min(...ys)) * 0.12 || 0.05
  const y0 = Math.min(...ys) - yPad, y1 = Math.max(...ys) + yPad
  const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R)
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B)
  const ticks = (a, b, n = 4) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
  const line = p.frontier.map((q, i) => `${i ? 'L' : 'M'}${X(q.risk).toFixed(1)},${Y(q.ret).toFixed(1)}`).join('')
  return (
    <figure className="frontier">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="효율적 투자선과 내 포트폴리오 위치">
        {ticks(y0, y1).map((v) => (
          <g key={`y${v}`}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="grid" />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end">{(v * 100).toFixed(0)}%</text></g>
        ))}
        {ticks(x0, x1).map((v) => <text key={`x${v}`} x={X(v)} y={H - B + 16} textAnchor="middle">{(v * 100).toFixed(0)}%</text>)}
        <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" className="axis">위험 (연 변동성) →</text>
        <text x={4} y={14} className="axis">↑ 수익 (지난 연평균)</text>
        <path d={line} className="fl" />
        {placeLabels(p.stocks, X, Y, W, [
          // 표시(최소분산·샤프 최대·내 조합) 이름표 자리를 먼저 비워 둔다
          [X(p.min_var.risk) + 4, Y(p.min_var.ret) + 2, X(p.min_var.risk) + 100, Y(p.min_var.ret) + 20],
          [X(p.max_sharpe.risk) - 130, Y(p.max_sharpe.ret) - 22, X(p.max_sharpe.risk) + 8, Y(p.max_sharpe.ret) + 6],
          [X(p.me.risk) - 100, Y(p.me.ret) - 10, X(p.me.risk) + 10, Y(p.me.ret) + 10],
        ]).map(({ s, lx, anchor, show }) => (
          <g key={s.code}><circle cx={X(s.risk)} cy={Y(s.ret)} r={3.5} className="st"><title>{s.name} 비중 {(s.weight * 100).toFixed(0)}%</title></circle>
            {show && <text x={lx} y={Y(s.ret) + 4} textAnchor={anchor} className="stl">{s.name}</text>}</g>
        ))}
        <g><rect x={X(p.min_var.risk) - 5} y={Y(p.min_var.ret) - 5} width={10} height={10} className="mv" />
          <text x={X(p.min_var.risk) + 8} y={Y(p.min_var.ret) + 14} className="lab">가장 낮은 위험</text></g>
        <g><path d={`M${X(p.max_sharpe.risk)},${Y(p.max_sharpe.ret) - 7}l6,11h-12z`} className="ms" />
          <text x={X(p.max_sharpe.risk) - 8} y={Y(p.max_sharpe.ret) - 9} textAnchor="end" className="lab">위험 대비 수익 최고</text></g>
        <circle cx={X(p.me.risk)} cy={Y(p.me.ret)} r={7} className="me" />
        <text x={X(p.me.risk) - 12} y={Y(p.me.ret) + 5} textAnchor="end" className="mel">지금 내 조합</text>
      </svg>
      <figcaption className="muted">
        선 = 효율적 투자선(같은 종목으로 비중을 바꿔 만들 수 있는 조합 중, 같은 위험에서 지난 수익이 가장 높았던 조합들) ·
        ■ 최소분산 · ▲ 샤프 지수 최대 · ● 지금 내 조합 · 작은 점 = 각 종목
      </figcaption>
    </figure>
  )
}

const AI_LABEL = { gemini: 'Google Gemini', openrouter: 'OpenRouter 무료 모델', anthropic: 'Claude' }

/** 내 보유 종목 AI 코멘트 (누를 때만 불러온다: 무료 한도 아끼기) */
export function AiComment({ holdKey, url = '/api/me/risk/ai' }) {
  const status = useApi('/api/ai/status').data
  const [asked, setAsked] = useState(null) // 누른 시점의 보유 구성
  const res = useApi(asked ? `${url}?k=${encodeURIComponent(asked)}` : null)
  const [open, setOpen] = useState(null)
  if (!status?.enabled) return null
  const d = asked && asked.startsWith(holdKey) ? res.data : null
  return (
    <div className="ai-comment">
      <h3>AI 코멘트 <small className="muted">내 보유 종목을 숫자로 풀어 드려요</small></h3>
      {!asked && <button className="btn primary" onClick={() => setAsked(holdKey)}>AI 코멘트 보기</button>}
      {asked && !d && !res.error && <p className="note">AI가 읽는 중…</p>}
      {asked && res.error && <p className="form-err">지금은 AI 코멘트를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.
        <button className="btn link sm" onClick={() => setAsked(`${holdKey}#${Date.now()}`)}>다시</button></p>}
      {d && (
        <div className="ai-brief">
          <ol>
            {d.sentences.map((s, i) => (
              <li key={s.text}>
                <p>{s.text}</p>
                <div className="ai-src">
                  {s.sources.map((f) => (
                    <button key={f.id} className={open === `${i}${f.id}` ? 'on' : ''} onClick={() => setOpen(open === `${i}${f.id}` ? null : `${i}${f.id}`)}>{f.label}</button>
                  ))}
                </div>
                {s.sources.map((f) => open === `${i}${f.id}` && <p key={f.id} className="ai-fact">{f.label}: <b>{f.value}</b></p>)}
              </li>
            ))}
          </ol>
          <p className="note">{d.at} · AI({AI_LABEL[d.provider] ?? 'AI'})가 위 위험도 숫자만 근거로 쓴 설명이에요. 사고팔거나 비중을 바꾸라는 권유가 아니에요.</p>
        </div>
      )}
    </div>
  )
}

/** 과거 재현: 지난 1년 지금 비중을 그대로 들고 있었다면 (코스피와 비교). 앞날 예측이 아니다 */
function ReplayChart({ r, m }) {
  const W = 600, H = 220, L = 44, R = 118, T = 14, B = 26
  const all = [...r.mine, ...r.kospi, 0]
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.08 || 1
  const y0 = lo - pad, y1 = hi + pad
  const X = (i) => L + (i / (r.dates.length - 1)) * (W - L - R)
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B)
  const path = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const ticks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4)
  const months = r.dates.map((d, i) => [d, i]).filter(([d], i, a) => i === 0 || d.slice(5, 7) !== a[i - 1][0].slice(5, 7))
  const last = r.dates.length - 1
  return (
    <figure className="replay">
      <h4>지난 1년, 지금 비중을 그대로 들고 있었다면 <small className="muted">과거 재현 · 앞날 예측이 아니에요</small></h4>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`지난 1년 내 조합 ${r.mine_pct}%, 코스피 ${r.kospi_pct}%`}>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="grid" /><text x={L - 6} y={Y(v) + 4} textAnchor="end">{v.toFixed(0)}%</text></g>)}
        <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} className="zero" />
        {months.filter((_, k) => k % 2 === 0).map(([d, i]) => <text key={d} x={X(i)} y={H - 6} textAnchor="middle">{+d.slice(5, 7)}월</text>)}
        <path d={path(r.kospi)} className="kospi" />
        <path d={path(r.mine)} className="mine" />
        <text x={X(last) + 6} y={Y(r.mine[last]) + 4} className="mine-l">내 조합 {r.mine_pct > 0 ? '+' : ''}{r.mine_pct}%</text>
        <text x={X(last) + 6} y={Y(r.kospi[last]) + 4} className="kospi-l">코스피 {r.kospi_pct > 0 ? '+' : ''}{r.kospi_pct}%</text>
      </svg>
      <figcaption className="muted">
        같은 기간 최대 하락: 내 조합 {(m.mdd_1y * 100).toFixed(0)}% · 코스피 {r.kospi_mdd}%. 비중을 매일 같게 유지했다고 가정한 계산이라 실제 계좌 수익률과 다를 수 있어요.
      </figcaption>
    </figure>
  )
}
