import { useEffect, useMemo, useState } from 'react'
import { Modal, SourceBadge, useAuth } from './auth.jsx'
import { num, pct, tone, useApi } from './lib.js'
import { StressTest, ValueCheck } from './diagnose.jsx'
import { AiComment, PortfolioView, RiskSummary, totals, useRisk } from './risk.jsx'

const won = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.round(Math.abs(v)))}원`
const SORTS = [['value', '평가금액'], ['ret', '수익률'], ['today', '오늘'], ['name', '이름']]
const COLORS = ['#3b5bdb', '#f59e0b', '#4fae7a', '#ed836a', '#8b5cf6', '#0ea5e9', '#e11d48', '#a3a9b5']

/** 내 주식: 증권 앱의 잔고 화면처럼 평가금액·손익, 보유 표(추가·수정·삭제), 비중, AI 코멘트, 위험 분석 */
export function MyStocksPage({ onStock }) {
  const a = useAuth()
  const [demo, setDemo] = useState(false) // 로그인 없이 예시 포트폴리오로 체험
  const mineRes = useRisk(30000) // 30초마다 시세를 새로 받는다
  const demoRes = useApi(!a.user && demo ? '/api/demo/risk' : null)
  const { data: d, holdKey, loading } = a.user ? mineRes : { ...demoRes, holdKey: 'demo' }
  const isDemo = !a.user
  const [sort, setSort] = useState('value')
  const [edit, setEdit] = useState(null) // 수정할 보유 행 또는 'new'
  const [by, setBy] = useState('stock')

  if (!a.user && !demo) {
    return (
      <section className="card my-empty">
        <h2>내 주식</h2>
        <p>보유 종목을 넣으면 <b>내 위험이 어느 종목에서 오는지</b>, <b>사실상 몇 종목에 나눠 투자한 효과인지</b>, <b>코로나 폭락 같은 과거 하락장을 지금 비중으로 다시 겪으면 얼마나 빠지는지</b>, PER·PBR로 본 내 주식의 가격 수준을 계산하고 AI가 쉬운 말로 풀어 드려요.</p>
        <div className="btn-row">
          <button className="btn primary" onClick={() => setDemo(true)}>예시 포트폴리오로 바로 보기</button>
          <button className="btn" onClick={() => a.open('login')}>로그인 / 회원가입</button>
        </div>
        <p className="note">예시는 삼성전자·SK하이닉스 등 6종목 3,000만원의 가상 보유예요. 추천 종목이 아니에요.</p>
      </section>
    )
  }
  const rows = d?.holdings ?? []
  const t = rows.length ? totals(rows) : null

  return (
    <div className="my-page">
      {isDemo && (
        <div className="demo-banner">
          <span><b>예시 포트폴리오</b>를 보고 있어요 · 가상 보유(6종목, 약 3,000만원)이고 추천 종목이 아니에요.</span>
          <button className="btn primary sm" onClick={() => a.open('login')}>내 주식으로 해 보기</button>
        </div>
      )}
      <section className="card my-sum">
        <div className="my-sum-head">
          <h2>{isDemo ? '예시 포트폴리오' : '내 주식'} <small className="muted">{rows.length}종목{isDemo ? '' : ' · 30초마다 시세 갱신'}</small></h2>
          {!isDemo && <button className="btn primary" onClick={() => setEdit('new')}>+ 종목 추가</button>}
        </div>
        {!d && loading && <div className="state">불러오는 중…</div>}
        {d && !rows.length && (
          <div className="state">아직 등록한 종목이 없어요. "+ 종목 추가"로 수량과 평균 단가를 넣으면 평가금액과 손익을 계산해 드려요.</div>
        )}
        {t && (
          <div className="my-sum-nums">
            <div className="big"><small>총 평가금액</small><b>{num(Math.round(t.value))}<em>원</em></b></div>
            <div><small>평가손익</small><b className={tone(t.profit)}>{won(t.profit)}</b><em className={tone(t.ret)}>{pct(t.ret)}</em></div>
            <div><small>매입금액</small><b>{num(Math.round(t.cost))}원</b></div>
            <div><small>오늘 손익</small><b className={tone(t.today)}>{won(t.today)}</b><em className={tone(t.todayPct)}>{pct(t.todayPct)}</em></div>
          </div>
        )}
      </section>

      {rows.length > 0 && (
        <section className="card my-table-card">
          <h2>보유 종목
            <span className="seg">{SORTS.map(([v, l]) => <button key={v} className={sort === v ? 'on' : ''} onClick={() => setSort(v)}>{l}</button>)}</span>
          </h2>
          <HoldingTable rows={rows} sort={sort} onStock={onStock} onEdit={isDemo ? null : setEdit} />
          <p className="note">평균 단가는 직접 입력하거나 증권사 연결로 불러온 값이에요. 수익률은 지금 가격 ÷ 평균 단가 − 1, 오늘 손익은 오늘 등락률로 계산했어요(세금·수수료 제외).</p>
        </section>
      )}

      {rows.length > 0 && (
        <div className="my-two">
          <section className="card">
            <h2>비중
              <span className="seg">{[['stock', '종목별'], ['sector', '업종별']].map(([v, l]) => <button key={v} className={by === v ? 'on' : ''} onClick={() => setBy(v)}>{l}</button>)}</span>
            </h2>
            <Allocation items={by === 'stock' ? rows.map((x) => ({ name: x.name, share: x.share })) : d.sectors.map((x) => ({ name: x.sector, share: x.share }))} />
          </section>
          <section className="card ai-card">
            <AiComment holdKey={holdKey} url={isDemo ? '/api/demo/risk/ai' : undefined} />
          </section>
        </div>
      )}

      {d && rows.length > 0 && (
        <section className="card my-risk">
          <h2>위험 분석 <small className="muted">업종 쏠림 · 현대 포트폴리오 이론 · 지난 1년 과거 재현</small></h2>
          <RiskSummary d={d} demo={isDemo} />
          {d.portfolio?.ok && <PortfolioView p={d.portfolio} />}
          <p className="note">투자 권유가 아니에요. 지금 상태와 지난 기록을 알려 드리는 참고 정보예요.</p>
        </section>
      )}

      {d && rows.length > 0 && (d.value?.ok || d.stress?.some((e) => e.ok)) && (
        <section className="card my-dx">
          <h2>가치·위기 진단 <small className="muted">PER·PBR로 본 내 주식 · 과거 하락장 재현</small></h2>
          <ValueCheck v={d.value} />
          <StressTest s={d.stress} total={t?.value} />
        </section>
      )}

      {edit && <HoldingModal row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

/** 보유 표 (휴대폰에서는 카드처럼 접힘) */
function HoldingTable({ rows, sort, onStock, onEdit }) {
  const sorted = useMemo(() => [...rows].sort((x, y) => ({
    value: y.value - x.value, ret: (y.ret_pct ?? 0) - (x.ret_pct ?? 0),
    today: (y.today_pct ?? 0) - (x.today_pct ?? 0), name: x.name.localeCompare(y.name, 'ko'),
  })[sort]), [rows, sort])
  return (
    <div className="my-table-wrap">
      <table className="tbl my-table">
        <thead>
          <tr><th>종목</th><th>보유</th><th>평균 단가</th><th>현재가</th><th>평가금액</th><th>평가손익</th><th>수익률</th><th>비중</th><th /></tr>
        </thead>
        <tbody>
          {sorted.map((h) => {
            const profit = h.value - h.qty * h.avg
            return (
              <tr key={h.code}>
                <td data-label="종목">
                  <button className="link-name" onClick={() => onStock(h.code)}><b>{h.name}</b></button>
                  <small className="muted">{h.sector}</small> <SourceBadge source={h.source} />
                </td>
                <td data-label="보유">{num(h.qty)}주</td>
                <td data-label="평균 단가">{num(h.avg)}</td>
                <td data-label="현재가">{num(h.price)}<small className={tone(h.today_pct)}> {pct(h.today_pct)}</small></td>
                <td data-label="평가금액">{num(h.value)}</td>
                <td data-label="평가손익" className={tone(profit)}>{won(profit)}</td>
                <td data-label="수익률" className={tone(h.ret_pct)}><b>{pct(h.ret_pct)}</b></td>
                <td data-label="비중">{h.share}%</td>
                <td className="my-act">{onEdit && <button className="btn link sm" onClick={() => onEdit(h)}>수정</button>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** 비중 막대 (큰 7개 + 그 외) */
function Allocation({ items }) {
  const sorted = [...items].sort((a, b) => b.share - a.share)
  const top = sorted.length > 8 ? [...sorted.slice(0, 7), { name: '그 외', share: Math.round(sorted.slice(7).reduce((s, x) => s + x.share, 0) * 10) / 10 }] : sorted
  return (
    <div className="alloc">
      <div className="risk-bar" role="img" aria-label={top.map((x) => `${x.name} ${x.share}%`).join(', ')}>
        {top.map((x, i) => <span key={x.name} style={{ width: `${x.share}%`, background: COLORS[i % COLORS.length] }} />)}
      </div>
      <ul className="alloc-list">
        {top.map((x, i) => (
          <li key={x.name}><i style={{ background: COLORS[i % COLORS.length] }} /><span>{x.name}</span><b>{x.share}%</b></li>
        ))}
      </ul>
    </div>
  )
}

/** 종목 추가·수정·삭제 창 */
function HoldingModal({ row, onClose }) {
  const a = useAuth()
  const [pick, setPick] = useState(row ? { code: row.code, name: row.name, price: row.price } : null)
  const [q, setQ] = useState('')
  const [found, setFound] = useState([])
  const [qty, setQty] = useState(row?.qty ?? '')
  const [avg, setAvg] = useState(row?.avg ?? '')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const k = q.trim()
    if (!k) return
    let alive = true
    const t = setTimeout(() => fetch(`/api/board?q=${encodeURIComponent(k)}&sort=marcap&limit=6`).then((r) => r.json())
      .then((d) => alive && setFound(d.rows ?? [])).catch(() => {}), 200)
    return () => { alive = false; clearTimeout(t) }
  }, [q])
  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try { await a.saveHolding(pick.code, qty, avg); onClose() } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!confirm(`${row.name} 보유 기록을 지울까요?`)) return
    try { await a.removeHolding(row.code); onClose() } catch (x) { setErr(x.message) }
  }
  return (
    <Modal title={row ? `${row.name} 수정` : '종목 추가'} onClose={onClose}>
      {!pick ? (
        <div className="form">
          <label>종목 찾기<input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="종목 이름이나 코드" /></label>
          <ul className="pick-list">
            {(q.trim() ? found : []).map((r) => (
              <li key={r.code}><button type="button" onClick={() => { setPick({ code: r.code, name: r.name, price: r.close }); setAvg(Math.round(r.close)) }}>
                <b>{r.name}</b><small className="muted">{r.code}</small><span>{num(r.close)}원</span>
              </button></li>
            ))}
          </ul>
        </div>
      ) : (
        <form className="form" onSubmit={save}>
          <p className="note"><b>{pick.name}</b> · 지금 {num(pick.price)}원</p>
          <label>보유 수량(주)<input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} required autoFocus /></label>
          <label>평균 단가(원)<input type="number" min="1" value={avg} onChange={(e) => setAvg(e.target.value)} required /></label>
          {qty && avg && <p className="note">매입금액 {num(qty * avg)}원 · 지금 평가 {num(qty * pick.price)}원 (<span className={tone(pick.price / avg - 1)}>{pct((pick.price / avg - 1) * 100)}</span>)</p>}
          {err && <p className="form-err">{err}</p>}
          <button className="btn primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
          {row && <button type="button" className="btn link" onClick={remove}>이 종목 지우기</button>}
        </form>
      )}
    </Modal>
  )
}
