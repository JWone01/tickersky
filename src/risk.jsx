import { useState } from 'react'
import { InvestTypePicker, useAuth } from './auth.jsx'
import { bandOf, useApi } from './lib.js'

const LEVEL_COLOR = { 높음: 'var(--fear-2)', 보통: 'var(--fear-1)', 낮음: 'var(--greed-1)' }
const BAR_COLORS = ['var(--accent)', 'var(--fear-1)', 'var(--greed-1)', 'var(--neutral)']

/** 홈: 시장 분위기 + 내 주식 업종 쏠림 + 투자성향. 사고팔라는 말은 하지 않는다 */
export function RiskCard() {
  const a = useAuth()
  const [err, setErr] = useState(null)
  const holdKey = a.holdings.map((h) => `${h.code}:${h.qty}`).join(',')
  const { data: d } = useApi(a.user ? '/api/me/risk' : null, [holdKey, a.user?.invest_type])
  if (!a.user || !d) return null

  const top = d.sectors[0]
  // 큰 업종 3개 + 나머지
  const parts = d.sectors.length > 4
    ? [...d.sectors.slice(0, 3), { sector: '그 외', share: Math.round(d.sectors.slice(3).reduce((s, x) => s + x.share, 0) * 10) / 10 }]
    : d.sectors
  const pick = async (t) => {
    try { await a.setInvestType(t); setErr(null) } catch (x) { setErr(x.message) }
  }

  return (
    <section className="card risk-card">
      <h2>내 주식 위험도 <small className="muted">보유 종목 기준</small></h2>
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
        <div>
          <dt>내 투자 성향</dt>
          <dd><InvestTypePicker value={d.invest_type} onChange={pick} /></dd>
        </div>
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
      {!d.invest_type && <p className="note">투자 성향을 고르면 내 성향에 비해 위험한지도 알려 드려요.</p>}
      {!d.level && <p className="note">종목 화면의 채팅 아래에서 보유 종목을 등록하면 업종 쏠림을 볼 수 있어요.</p>}
      {err && <p className="form-err">{err}</p>}
      <p className="note">투자 권유가 아니에요. 지금 상태를 알려 드리는 참고 정보예요.</p>
    </section>
  )
}
