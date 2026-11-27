import { useState } from 'react'
import { useAuth } from './auth.jsx'
import { num, tone } from './lib.js'

const pc = (v, d = 1) => (v == null ? '–' : `${(v * 100).toFixed(d)}%`)
const sp = (v, d = 1) => (v == null ? '–' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
const x = (v, d = 1) => (v == null ? '–' : `${v.toFixed(d)}배`)
const man = (v) => `${num(Math.round(Math.abs(v) / 1e4))}만원`

/** 자기 지난 10년 PBR 중 지금 위치 (0 = 가장 쌌을 때, 100 = 가장 비쌌을 때) */
function PosBar({ p }) {
  if (!p) return <span className="muted">–</span>
  const label = p.pct >= 80 ? '비싼 구간' : p.pct <= 20 ? '싼 구간' : '중간'
  return (
    <span className="pos" title={`지난 ${Math.round(p.months / 12)}년 매달 말 PBR ${p.low.toFixed(2)}~${p.high.toFixed(2)}배, 중간값 ${p.median.toFixed(2)}배`}>
      <span className="pos-bar"><i style={{ left: `${p.pct}%` }} /></span>
      <small className={p.pct >= 80 ? 'hot' : p.pct <= 20 ? 'cool' : ''}>{label} {Math.round(p.pct)}%</small>
    </span>
  )
}

/** 가치 진단: 내 주식 전체의 PER·PBR·ROE·배당을 코스피와 비교하고, 종목마다 자기 과거 대비 위치를 보여 준다 */
export function ValueCheck({ v }) {
  if (!v?.ok) return null
  const m = v.mine, k = v.market || {}
  const chips = [
    ['이익 대비 주가 (PER)', x(m.per), k.per ? `코스피 ${x(k.per)}` : null, '주가가 1년 이익의 몇 배인지. 적자 종목도 이익을 빼는 쪽으로 합쳐 계산'],
    ['재산 대비 주가 (PBR)', x(m.pbr, 2), k.pbr ? `코스피 ${x(k.pbr, 2)}` : null, '주가가 회사 순자산의 몇 배인지'],
    ['자기자본 이익률 (ROE)', m.roe == null ? '–' : `${m.roe.toFixed(1)}%`, null, '순자산으로 1년에 얼마를 벌었는지 (PBR ÷ PER)'],
    ['배당수익률', m.div == null ? '–' : `${m.div.toFixed(2)}%`, k.div ? `코스피 ${k.div.toFixed(2)}%` : null, '지금 가격 기준 1년 배당'],
    ['적자 종목 비중', pc(v.loss_share, 0), null, '최근 1년 주당순이익이 0 이하인 종목의 평가금액 비중'],
  ]
  if (v.history) chips.push(['자기 과거보다 비싼 구간', pc(v.rich_share, 0), `싼 구간 ${pc(v.cheap_share, 0)}`, '지금 PBR이 그 종목의 지난 10년 중 상위 20%에 있는 종목의 비중'])
  return (
    <div className="dx">
      <h3>가치 진단 <small className="muted">PER·PBR·ROE·배당으로 본 내 주식 전체 · KRX 재무 자료</small></h3>
      <dl className="pf-grid">
        {chips.map(([a, b, c, t]) => <div key={a} title={t}><dt>{a}</dt><dd>{b}</dd><small>{c ?? t}</small></div>)}
      </dl>
      <div className="my-table-wrap">
        <table className="tbl dx-table">
          <thead><tr><th>종목</th><th>비중</th><th>PER</th><th>PBR</th><th>ROE</th><th>배당</th>{v.history && <th>자기 10년 PBR 중 지금</th>}</tr></thead>
          <tbody>
            {v.stocks.map((s) => (
              <tr key={s.code}>
                <td data-label="종목"><b>{s.name}</b>{s.loss && <small className="tag-loss">적자</small>}</td>
                <td data-label="비중">{pc(s.weight, 1)}</td>
                <td data-label="PER">{s.ok ? (s.per ? x(s.per) : '적자') : '–'}</td>
                <td data-label="PBR">{s.ok ? x(s.pbr, 2) : '–'}</td>
                <td data-label="ROE">{s.roe == null ? '–' : `${s.roe.toFixed(1)}%`}</td>
                <td data-label="배당">{s.div == null ? '–' : `${s.div.toFixed(1)}%`}</td>
                {v.history && <td data-label="10년 위치"><PosBar p={s.pbr_pos} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        업종마다 보통의 PBR이 달라서(은행 0.5배 안팎, 바이오 수 배) 코스피와 비교만으로 비싸다·싸다를 말하기 어려워요.
        그래서 종목마다 <b>자기 지난 10년(매달 말) PBR 중 지금이 어디쯤인지</b>를 함께 보여 드려요. 싸다고 오르거나 비싸다고 내린다는 뜻은 아니에요.
      </p>
    </div>
  )
}

/** 위기 재현 시험: 지금 비중으로 과거 큰 하락장의 고점에 들고 있었다면 바닥까지 얼마나 빠졌을지 */
export function StressTest({ s, total }) {
  const ok = (s || []).filter((e) => e.ok)
  if (!ok.length) return null
  const worst = Math.min(...ok.map((e) => Math.min(e.mine, e.kospi)))
  const W = (v) => `${Math.min(100, (Math.abs(v) / Math.abs(worst)) * 100)}%`
  return (
    <div className="dx">
      <h3>위기 재현 시험 <small className="muted">지금 비중 그대로 과거 하락장을 겪었다면 · 코스피 고점 → 저점</small></h3>
      <ul className="stress">
        {ok.map((e) => (
          <li key={e.name}>
            <div className="stress-head">
              <b>{e.name}</b>
              <small className="muted">{e.start.replaceAll('-', '.')} ~ {e.end.slice(5).replace('-', '.')} · {e.days}거래일</small>
            </div>
            <div className="stress-bars">
              <span>내 주식</span><i className="bar mine"><em style={{ width: W(e.mine) }} /></i><b className={tone(e.mine)}>{sp(e.mine)}</b>
              <span>코스피</span><i className="bar"><em style={{ width: W(e.kospi) }} /></i><b className={tone(e.kospi)}>{sp(e.kospi)}</b>
            </div>
            <small className="muted">
              지금 평가금액이라면 {e.loss_won < 0 ? '−' : '+'}{man(e.loss_won)}
              {' · '}가장 많이 빠진 종목 {e.worst.name} {sp(e.worst.ret, 0)}
              {e.excluded.length > 0 && ` · 그때 상장 전이라 뺀 종목: ${e.excluded.join(', ')} (${pc(1 - e.cover, 0)})`}
            </small>
          </li>
        ))}
      </ul>
      <p className="note">
        구간은 미리 정한 5개 사건의 코스피 고점과 저점이에요. 그 고점에 지금 비중대로 담고 저점까지 그대로 들고 있었다고 보고 KRX 일별 등락률로 다시 계산했어요.
        {total ? ` 금액은 지금 평가금액 ${man(total)} 기준이에요.` : ''} 앞날 예측이 아니에요. 다음 하락장은 다른 업종에서 올 수 있어요.
      </p>
    </div>
  )
}

// [이름, 값 표시, 키, 변화 표시(차이 → 글자, 작으면 null)]
const dP = (d) => (Math.abs(d) < 0.0005 ? null : `${d > 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}%p`)
const dX = (n) => (d) => (Math.abs(d) < 0.5 * 10 ** -n ? null : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(n)}`)
const ROWS = [
  ['가장 큰 업종', (b) => `${b.top_sector.sector} ${b.top_sector.share}%`],
  ['쏠림 단계', (b) => b.level],
  ['1년 변동 폭', (b) => pc(b.vol, 1), 'vol', dP],
  ['시장 따라 움직이는 정도', (b) => (b.beta == null ? '–' : `${b.beta.toFixed(2)}배`), 'beta', dX(2)],
  ['최근 1년 최대 하락', (b) => pc(b.mdd_1y, 1), 'mdd_1y', dP],
  ['비중으로 본 분산', (b) => (b.effective_n == null ? '–' : `${b.effective_n.toFixed(1)}종목`), 'effective_n', dX(1)],
  ['따로 움직이는 종목 수', (b) => (b.effective_bets == null ? '–' : `${b.effective_bets.toFixed(1)}개`), 'effective_bets', dX(1)],
  ['내 주식 PER', (b) => x(b.per), 'per', dX(1)],
  ['내 주식 PBR', (b) => x(b.pbr, 2), 'pbr', dX(2)],
  ['배당수익률', (b) => (b.div == null ? '–' : `${b.div.toFixed(2)}%`), 'div', (d) => (Math.abs(d) < 0.005 ? null : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%p`)],
  ['적자 종목 비중', (b) => pc(b.loss_share, 0), 'loss_share', dP],
]
const QUICK = [[1e6, '100만'], [5e6, '500만'], [1e7, '1,000만'], [3e7, '3,000만']]

/** 담기 전 점검: 이 종목을 N원어치 더하면 내 주식의 위험·가치 숫자가 어떻게 바뀌는지 미리 계산 */
export function WhatIf({ code, name }) {
  const a = useAuth()
  const [amount, setAmount] = useState(5e6)
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [demo, setDemo] = useState(false) // 로그인 없이 예시 포트폴리오로
  if (!a.user && !demo) {
    return (
      <div className="whatif">
        <p>로그인하고 보유 종목을 등록하면, <b>{name}</b>을(를) 내 주식에 더했을 때 쏠림·변동성·PER·과거 하락장 숫자가 어떻게 바뀌는지 미리 계산해 볼 수 있어요.</p>
        <div className="btn-row">
          <button className="btn primary" onClick={() => setDemo(true)}>예시 포트폴리오로 해 보기</button>
          <button className="btn" onClick={() => a.open('login')}>로그인 / 회원가입</button>
        </div>
      </div>
    )
  }
  const run = async (amt = amount) => {
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/${a.user ? 'me' : 'demo'}/whatif?code=${code}&amount=${Math.round(amt)}`)
      const d = await r.json()
      if (!r.ok) throw new Error(d.detail || '계산하지 못했어요')
      setRes(d)
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const stressNames = res ? Object.keys(res.after.stress || {}) : []
  return (
    <div className="whatif">
      <p className="whatif-lead">
        <b>{name}</b>을(를) {a.user ? '지금 내 주식' : <>예시 포트폴리오 <small className="muted">(삼성전자·SK하이닉스 등 6종목, 3,000만원)</small></>}에 더하면 숫자가 어떻게 바뀌는지 미리 계산해요. 실제 주문과는 관계없어요.
      </p>
      <form className="whatif-form" onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>더해 볼 금액
          <span className="won-input"><input type="number" min="1" step="1" value={Math.round(amount / 1e4)} onChange={(e) => setAmount(+e.target.value * 1e4)} />만원</span>
        </label>
        <span className="seg">{QUICK.map(([v, l]) => <button type="button" key={v} className={amount === v ? 'on' : ''} onClick={() => { setAmount(v); run(v) }}>{l}</button>)}</span>
        <button className="btn primary" disabled={busy}>{busy ? '계산 중…' : '계산하기'}</button>
      </form>
      {err && <p className="form-err">{err}</p>}
      {res && (
        <>
          <p className="note">
            {num(res.price)}원 기준 약 {num(Math.floor(res.qty))}주 · {res.sector} 업종
            {res.share_after != null && ` · 더하면 내 주식의 ${res.share_after}%`}
          </p>
          <div className="my-table-wrap">
            <table className="tbl whatif-table">
              <thead><tr><th>항목</th>{res.before && <th>지금</th>}<th>{res.before ? '더하면' : `${name}만 담으면`}</th>{res.before && <th>변화</th>}</tr></thead>
              <tbody>
                {ROWS.map(([label, f, key, df]) => {
                  const b = res.before, c = res.after
                  const delta = b && key && b[key] != null && c[key] != null ? df(c[key] - b[key]) : null
                  return (
                    <tr key={label}>
                      <td>{label}</td>
                      {b && <td>{f(b)}</td>}
                      <td>{f(c)}</td>
                      {b && <td className="chg">{delta ?? <span className="muted">–</span>}</td>}
                    </tr>
                  )
                })}
                {stressNames.map((n) => {
                  const b = res.before?.stress?.[n], c = res.after.stress[n]
                  return (
                    <tr key={n}>
                      <td>{n} 때라면</td>
                      {res.before && <td className={tone(b)}>{sp(b)}</td>}
                      <td className={tone(c)}>{sp(c)}</td>
                      {res.before && <td className="chg">{b != null ? dP(c - b) ?? <span className="muted">–</span> : '–'}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="note">사라·말라는 뜻이 아니에요. 더했을 때 숫자가 어떻게 바뀌는지만 계산한 참고 정보이고, 위험 숫자는 최근 1~3년, 하락장 줄은 그때의 실제 등락률로 계산했어요. '변화'는 더하기 전과 뒤의 차이일 뿐 좋고 나쁨을 뜻하지 않아요.</p>
        </>
      )}
    </div>
  )
}
