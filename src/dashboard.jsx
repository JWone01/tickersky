/** 홈 화면: 시장 날씨·오늘 장·AI 브리핑·뉴스·수급·가격 수준·업종·공매도 카드, 업종·오른/내린 종목 창 (App.jsx에서 나눔) */
import { useEffect, useState } from 'react'
import { AnalogChart, HistoryChart, MiniLine, TickGauge } from './charts.jsx'
import { Modal } from './auth.jsx'
import { WatchCard } from './watch.jsx'
import { HeatmapCard, HotRoomsCard, useWide } from './home.jsx'
import { RiskCard } from './risk.jsx'
import { FxCard } from './fx.jsx'
import { WEATHER, WeatherIcon } from './weather.jsx'
import { HotPostsCard } from './board.jsx'
import { bandOf, num, pct, tone, useApi, useCountUp, useLiveMarket, usePolling, useReady } from './lib.js'
import { MOOD, PLAIN, ago, eokFmt, levelOf, mmdd, signed, stamp, won } from './format.js'
import { CountNum, DayBars, Loading, StackBar } from './ui.jsx'

export function Dashboard({ onStock, onPost, onRoom }) {
  const wide = useWide() // 1400px 이상: 가운데 시장 정보 + 오른쪽 고정 사이드바
  const ov = usePolling('/api/overview', 60000)
  const live = useLiveMarket(10000)
  const [days, setDays] = useState(250)
  const hist = useApi(`/api/history?days=${days}`)
  const an = useApi('/api/analogs')
  const ex = usePolling('/api/extras', 60000) // 업종 등락이 장중에 바뀐다
  const fx = usePolling('/api/fx', 120000)

  return (
    <Loading state={ov}>
      {(daily) => {
        // 실시간 점수가 있으면 점수·변화·구성 지표를 실시간 값으로 바꾼다 (요약 문장·과거 비교는 전날 마감 기준)
        const d = live ? {
          ...daily, score: live.score, band: live.band,
          change_1d: live.change_1d, change_1w: live.change_1w, change_1m: live.change_1m,
          components: daily.components.map((c) => ({ ...c, score: live.components[c.key], raw: live.raw[c.key] })),
        } : daily
        const up = an.data ? an.data.items.filter((x) => x.fwd20 > 0).length : null
        const sideCards = (
          <>
            <HotPostsCard onOpen={onPost} onMore={() => onPost(null)} />
            <WatchCard onStock={onStock} />
            <HotRoomsCard onRoom={onRoom} />
          </>
        )
        return (
          <div className={wide ? 'home' : ''}>
          <div className="grid">
            <section className="fcard fhero">
              <span className="fcard-head">
                <b>지금 시장 분위기</b>
                <small>{live ? stamp(live) : `${mmdd(d.asof)} 마감`}</small>
              </span>
              <span className="fcard-body">
                <i className="br tl" /><i className="br tr" /><i className="br bl" /><i className="br brr" />
                <TickGauge score={d.score} />
              </span>
              <div className="score">
                <strong><CountNum value={d.score} /></strong>
                <span className="band" style={{ background: bandOf(d.score).color }}>{d.band}</span>
              </div>
              <p className="weather-line"><WeatherIcon band={d.band} size={22} /> 오늘의 증시 날씨: <b>{WEATHER[d.band]?.name}</b></p>
              <p className="mood">{MOOD[d.band]}</p>
              {live?.provisional && <p className="note center">장중 점수는 바뀔 수 있어요. 장이 끝나면 확정돼요.</p>}
              <div className="deltas">
                {[['어제', d.change_1d], ['1주 전', d.change_1w], ['한 달 전', d.change_1m]].map(([k, v]) => (
                  <div key={k}><small>{k}보다</small><b className={tone(v)}>{signed(v)}</b></div>
                ))}
              </div>
            </section>

            {wide && <MarketCard d={d} live={live} onStock={onStock} />}

            <TopNews briefing={d.briefing} onStock={onStock} />

            {!wide && <HotPostsCard onOpen={onPost} onMore={() => onPost(null)} />}

            {!wide && <MarketCard d={d} live={live} onStock={onStock} />}

            <HeatmapCard onStock={onStock} />

            <FxCard fx={fx.data} onOpen={(k) => { location.hash = `#fx/${k}` }} />

            <RiskCard onMy={() => { location.hash = '#my' }} />

            {!wide && <WatchCard onStock={onStock} />}
            {!wide && <HotRoomsCard onRoom={onRoom} />}

            <section className="card wide">
              <h2>왜 이런 분위기일까요?</h2>
              <div className="comps">
                {d.components.map((c) => {
                  const p = PLAIN[c.key]
                  const color = bandOf(c.score).color
                  return (
                    <div key={c.key} className="comp">
                      <div className="comp-head">
                        <b>{p?.name ?? c.name}</b>
                        <span className="pill" style={{ color, borderColor: color }}>{levelOf(c.score)}</span>
                      </div>
                      <div className="bar"><span style={{ width: `${Math.max(c.score, 3)}%`, background: color }} /></div>
                      <p>{p ? p.text(c.raw, c.score) : c.desc}</p>
                    </div>
                  )
                })}
              </div>
            </section>

            {ex.data && <Extras d={ex.data} live={live} onStock={onStock} />}

            <section className="card wide">
              <h2>
                분위기 변화
                <span className="seg">
                  {[[60, '3개월'], [250, '1년'], [750, '3년'], [3000, '전체']].map(([v, l]) => (
                    <button key={v} className={days === v ? 'on' : ''} onClick={() => setDays(v)}>{l}</button>
                  ))}
                </span>
              </h2>
              <div className="legend">
                <span><i style={{ background: 'var(--accent)' }} />시장 분위기 점수</span>
                <span><i style={{ background: 'var(--muted)' }} />코스피</span>
              </div>
              <Loading state={hist}>{(h) => <HistoryChart {...h} />}</Loading>
            </section>

            <section className="card wide">
              <h2>지금과 비슷했던 과거에는?</h2>
              {up != null && (
                <p className="lead">
                  비슷한 분위기였던 과거 {an.data.items.length}번 중 <b className="up">{up}번</b>은 한 달 뒤 코스피가 올랐고,{' '}
                  <b className="down">{an.data.items.length - up}번</b>은 내렸어요.{' '}
                  <span className="muted">평소에도 한 달 뒤 오른 비율이 {d.house_view.base_stats.win20.toFixed(0)}%라, 사례가 적은 만큼 참고만 해 주세요.</span>
                </p>
              )}
              <Loading state={an}>
                {(a) => (
                  <div className="analogs">
                    <div>
                      <AnalogChart items={a.items} />
                      <small className="muted">선 하나가 과거의 한 시점이에요. 그날부터 석 달 동안 코스피가 어떻게 움직였는지 보여줘요.</small>
                    </div>
                    <table className="tbl compact">
                      <thead><tr><th>날짜</th><th>한 달 뒤</th><th>석 달 뒤</th></tr></thead>
                      <tbody>
                        {a.items.map((x) => (
                          <tr key={x.date}>
                            <td>{x.date.replaceAll('-', '.')}</td>
                            <td className={tone(x.fwd20)}>{pct(x.fwd20, 1)}</td>
                            <td className={tone(x.fwd60)}>{pct(x.fwd60, 1)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Loading>
            </section>
          </div>
          {wide && <aside className="home-side">{sideCards}</aside>}
          </div>
        )
      }}
    </Loading>
  )
}

/* ------------------------------------------------------------ KRX 참고 정보 (점수와 별개) */

const WHO = { foreign: '외국인', inst: '기관', indiv: '개인' }

/** 많이 본 뉴스 순위 (네이버 증권 조회수 순) + 오늘의 한 줄 요약 */
const SENT = { 2: ['매우 긍정', 'up'], 1: ['긍정', 'up'], '-1': ['부정', 'down'], '-2': ['매우 부정', 'down'] }

function TopNews({ briefing, onStock }) {
  const aiOn = useApi('/api/ai/status').data?.enabled
  const [pick, setPick] = useState(null)
  const view = pick ?? (aiOn ? 'ai' : 'rank') // AI 키가 있으면 AI 브리핑을 먼저
  const news = usePolling('/api/news/rank?size=15', 120000)
  const title = { ai: 'AI 시장 브리핑', rank: '지금 많이 본 뉴스', brief: '오늘의 한 줄 요약' }[view]
  const tabs = [...(aiOn ? [['ai', 'AI 브리핑']] : []), ['rank', '많이 본 뉴스'], ['brief', '한 줄 요약']]
  return (
    <section className="card top-news">
      <h2>
        {title}
        {view === 'rank' && news.data && <small>{news.data.updated} 기준 · 조회수 순</small>}
        <span className="seg">
          {tabs.map(([v, l]) => <button key={v} className={view === v ? 'on' : ''} onClick={() => setPick(v)}>{l}</button>)}
        </span>
      </h2>
      {view === 'ai' ? <AiBrief /> : view === 'brief'
        ? <ul className="brief">{briefing.map((l) => <li key={l}>{l}</li>)}</ul>
        : (
          <Loading state={news}>
            {(d) => (
              <ol className="rank-news scroll">
                {d.items.map((it) => (
                  <li key={it.url}>
                    <span className={`rk ${it.rank <= 3 ? 'hot' : ''}`}>{it.rank}</span>
                    <div>
                      <a href={it.url} target="_blank" rel="noopener noreferrer">{it.title}</a>
                      <div className="news-meta">
                        {it.related.map((r) => (
                          <button key={r.code} className="co-chip" onClick={() => onStock(r.code)} title="종목 화면으로">
                            {r.name} <em className={tone(r.change_pct)}>{pct(r.change_pct, 1)}</em>
                          </button>
                        ))}
                        {SENT[it.sentiment] && <span className={`ai-tag ${SENT[it.sentiment][1]}`} title="AI가 제목으로 매긴 시장 심리 방향">AI {SENT[it.sentiment][0]}</span>}
                        <span>{it.office}</span><time>{ago(it.time)}</time>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Loading>
        )}
    </section>
  )
}

const AI_NAME = { gemini: 'Google Gemini', openrouter: 'OpenRouter 무료 모델', anthropic: 'Claude' }

/** AI 시장 브리핑: 문장마다 근거 숫자를 칩으로. 근거 없는 문장·사고팔라는 표현은 서버에서 버린다 */
function AiBrief() {
  const b = usePolling('/api/ai/briefing', 600000)
  const [open, setOpen] = useState(null)
  return (
    <Loading state={b}>
      {(d) => (
        <div className="ai-brief">
          <ol>
            {d.sentences.map((s, i) => (
              <li key={s.text}>
                <p>{s.text}</p>
                <div className="ai-src">
                  {s.sources.map((f) => (
                    <button key={f.id} className={open === `${i}${f.id}` ? 'on' : ''} onClick={() => setOpen(open === `${i}${f.id}` ? null : `${i}${f.id}`)}>
                      {f.label}
                    </button>
                  ))}
                </div>
                {s.sources.map((f) => open === `${i}${f.id}` && <p key={f.id} className="ai-fact">{f.label}: <b>{f.value}</b></p>)}
              </li>
            ))}
          </ol>
          <p className="note">{d.at} · AI({AI_NAME[d.provider] ?? 'AI'})가 이 사이트의 숫자만 근거로 쓴 해설이에요. 칩을 누르면 근거 숫자가 보여요. 사고팔라는 권유가 아니에요.</p>
        </div>
      )}
    </Loading>
  )
}

function Extras({ d, live, onStock }) {
  if (!d.flows && !d.valuation && !d.sectors && !d.shorting) return null
  return (
    <div className="extras">
      {d.flows && <FlowsCard f={d.flows} />}
      {d.valuation && <ValuationCard v={d.valuation} />}
      {d.sectors && <SectorsCard s={d.sectors} live={live} onStock={onStock} />}
      {d.shorting && <ShortingCard s={d.shorting} />}
    </div>
  )
}

function FlowsCard({ f }) {
  const [span, setSpan] = useState('today')
  const vals = f[span]
  const keys = Object.keys(WHO)
  const max = Math.max(...keys.map((k) => Math.abs(vals[k]))) || 1
  const buyer = keys.reduce((a, b) => (vals[a] > vals[b] ? a : b))
  const seller = keys.reduce((a, b) => (vals[a] < vals[b] ? a : b))
  const when = span === 'today' ? '오늘' : '최근 한 달 동안'
  return (
    <section className="card x2">
      <h2>
        누가 사고 팔았나
        <span className="seg">
          {[['today', '오늘'], ['month', '한 달']].map(([v, l]) => (
            <button key={v} className={span === v ? 'on' : ''} onClick={() => setSpan(v)}>{l}</button>
          ))}
        </span>
      </h2>
      <p className="lead small">
        {when} 가장 많이 산 쪽은 <b className="up">{WHO[buyer]}({won(vals[buyer])})</b>,
        가장 많이 판 쪽은 <b className="down">{WHO[seller]}({won(vals[seller])})</b>이에요.
      </p>
      <div className="flows">
        {keys.map((k) => (
          <div key={k} className="flow-row">
            <span>{WHO[k]}</span>
            <div className="flow-track">
              <span
                className={vals[k] >= 0 ? 'buy' : 'sell'}
                style={{ width: `${(Math.abs(vals[k]) / max) * 50}%` }}
              />
            </div>
            <b className={tone(vals[k])}>{vals[k] >= 0 ? '+' : '−'}{won(vals[k])}</b>
          </div>
        ))}
      </div>
      <small className="muted">코스피·코스닥 합계, 순매수 금액(산 금액 − 판 금액) · {f.date}</small>
    </section>
  )
}

function ValuationCard({ v }) {
  const cheap = v.pbr_pct < 50
  const rank = cheap ? `하위 ${Math.max(1, v.pbr_pct)}%` : `상위 ${Math.max(1, 100 - v.pbr_pct)}%`
  const color = ['var(--greed-2)', 'var(--greed-1)', 'var(--neutral)', 'var(--fear-1)', 'var(--fear-2)'][Math.min(4, Math.floor(v.pbr_pct / 20))]
  return (
    <section className="card x2">
      <h2>지금 시장, 비싼가요 싼가요?</h2>
      <div className="score left">
        <span className="band" style={{ background: color }}>{v.level}</span>
      </div>
      <p className="lead small">
        코스피 가격을 회사들이 가진 재산과 비교하면, {v.since}년 이후 {rank} 수준이에요.
      </p>
      <MiniLine data={v.pbr_series} unit="배" color={color} />
      <dl className="facts">
        <dt>회사 재산 대비 주가</dt><dd>{v.pbr.toFixed(2)}배</dd>
        <dt>회사 이익 대비 주가</dt><dd>{v.per.toFixed(1)}배</dd>
        <dt>배당수익률</dt><dd>{v.div.toFixed(1)}%</dd>
      </dl>
      <small className="muted">싸다고 곧 오른다는 뜻은 아니에요. 최근 3년 추이 · {v.date}</small>
    </section>
  )
}

function SectorsCard({ s, live, onStock }) {
  const [span, setSpan] = useState('chg_1d')
  const [open, setOpen] = useState(null) // 누른 업종 이름
  const rows = s.rows
  const sorted = [...rows].filter((r) => r[span] != null).sort((a, b) => b[span] - a[span])
  const max = Math.max(...sorted.map((r) => Math.abs(r[span]))) || 1
  const top = sorted[0], bottom = sorted[sorted.length - 1]
  const when = span === 'chg_1d' && s.live ? `${stamp(live) || '실시간'} · 구성 종목으로 낸 추정치` : `${mmdd(s.asof)} 마감 · 코스피 업종 지수`
  return (
    <section className="card x2">
      <h2>
        어떤 업종이 올랐나
        <span className="seg">
          {[['chg_1d', '오늘'], ['chg_1w', '1주']].map(([v, l]) => (
            <button key={v} className={span === v ? 'on' : ''} onClick={() => setSpan(v)}>{l}</button>
          ))}
        </span>
      </h2>
      {top && (
        <p className="lead small">
          가장 강한 업종은 <b className={tone(top[span])}>{top.name}({pct(top[span], 1)})</b>,
          가장 약한 업종은 <b className={tone(bottom[span])}>{bottom.name}({pct(bottom[span], 1)})</b>이에요.
        </p>
      )}
      <div className="tiles">
        {sorted.map((r) => {
          const v = r[span]
          const a = 0.12 + 0.7 * (Math.abs(v) / max)
          const bg = v === 0 ? 'var(--bg)' : `color-mix(in srgb, ${v > 0 ? 'var(--up)' : 'var(--down)'} ${Math.round(a * 100)}%, transparent)`
          return r.has_members ? (
            <button key={r.name} className="tile clickable" style={{ background: bg }} onClick={() => setOpen(r.name)}
              title={`${r.name} 종목 보기`}>
              <span>{r.name}</span>
              <b>{pct(v, 1)}</b>
            </button>
          ) : (
            <div key={r.name} className="tile" style={{ background: bg }}>
              <span>{r.name}</span>
              <b>{pct(v, 1)}</b>
            </div>
          )
        })}
      </div>
      <small className="muted">{when}{rows.some((r) => r.has_members) && ' · 업종을 누르면 종목을 볼 수 있어요'}</small>
      {open && <SectorModal name={open} when={stamp(live)} names={sorted.filter((r) => r.has_members).map((r) => r.name)}
        onClose={() => setOpen(null)} onStock={(c) => { setOpen(null); onStock(c) }} />}
    </section>
  )
}

const SECTOR_SORT = [['marcap', '시가총액'], ['up', '많이 오른'], ['down', '많이 내린'], ['amount', '거래대금']]

/** 업종 구성 종목 (지금 시세). 위쪽에서 다른 업종으로 바로 바꿀 수 있다 */
function SectorModal({ name: n0, names, when, onClose, onStock }) {
  const [name, setName] = useState(n0)
  const [sort, setSort] = useState('marcap')
  const res = useApi(`/api/sectors/${encodeURIComponent(name)}`)
  const d = res.data
  const rows = d ? [...d.rows].sort((a, b) => ({
    marcap: b.marcap - a.marcap, amount: b.amount - a.amount,
    up: b.change_pct - a.change_pct, down: a.change_pct - b.change_pct,
  })[sort]) : []
  return (
    <Modal title="업종별 종목" onClose={onClose} wide>
      <div className="movers-bar">
        <select value={name} onChange={(e) => setName(e.target.value)} aria-label="업종">
          {names.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        {d?.live && when && <span className={`live ${when.startsWith('실시간') ? 'on' : ''}`}><i />{when}</span>}
        <span className="seg">
          {SECTOR_SORT.map(([k, l]) => (
            <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{l}</button>
          ))}
        </span>
      </div>
      {d && (
        <p className="note">
          {d.rows.length}종목 중 <b className="up">{d.up}개 오름</b> · {d.flat}개 보합 · <b className="down">{d.down}개 내림</b>
        </p>
      )}
      <Loading state={res}>
        {() => (
          <div className="movers-list scroll">
            <table className="tbl list">
              <thead><tr><th>#</th><th>종목명</th><th>현재가</th><th>등락률</th><th>시가총액</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.code} onClick={() => onStock(r.code)} title="종목 화면으로">
                    <td className="muted">{i + 1}</td>
                    <td><b>{r.name}</b></td>
                    <td>{num(r.close)}</td>
                    <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                    <td>{eokFmt(r.marcap)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="state">해당하는 종목이 없어요.</div>}
          </div>
        )}
      </Loading>
      <p className="note">코스피 업종 지수에 들어 있는 종목이에요(우선주 제외). 종목을 누르면 차트로 가요.</p>
    </Modal>
  )
}

function ShortingCard({ s }) {
  return (
    <section className="card x2">
      <h2>공매도 동향</h2>
      <p className="lead small">
        주가가 내릴 것에 거는 거래(공매도)가 최근 한 달 전체 거래의 <b>{s.recent.toFixed(2)}%</b>였어요.
        지난 1년 평균({s.base.toFixed(2)}%)과 비교하면 <b>{s.level}</b> 수준이에요.
      </p>
      <MiniLine data={s.series} unit="%" baseline={s.base} color="var(--fear-1)" />
      <small className="muted">
        점선: 1년 평균 · KRX는 공매도 거래를 이틀 늦게 공개해요 ({s.date}까지)
        {s.ban_note && ' · 2023년 11월~2025년 3월은 공매도가 금지돼 있던 기간이라 값이 매우 낮아요'}
      </small>
    </section>
  )
}

/* ------------------------------------------------------------ 오늘 장 마감 카드 (사용량 카드 방식) */

const MKT_NAME = { ALL: '전체', KOSPI: '코스피', KOSDAQ: '코스닥' }

function MarketCard({ d, live, onStock }) {
  const [mkt, setMkt] = useState('ALL')
  const [hover, setHover] = useState(null)
  const [movers, setMovers] = useState(null) // 누른 구분: up · flat · down
  // 누르자마자 보이도록 오늘 목록을 미리 받아 둔다
  useEffect(() => { loadMovers(`/api/movers?date=&market=${mkt}`).catch(() => {}) }, [mkt])
  const hist = useApi('/api/history?days=30')
  const ready = useReady()
  const b = d.breadth_by?.[mkt] ?? d.breadth
  const total = b.up + b.flat + b.down
  const upPct = total ? (b.up / total) * 100 : 0
  const upPctN = useCountUp(upPct)
  const parts = [
    { key: 'up', label: '오른 종목', value: b.up, color: 'var(--up)' },
    { key: 'flat', label: '보합', value: b.flat, color: 'var(--neutral)' },
    { key: 'down', label: '내린 종목', value: b.down, color: 'var(--down)' },
  ]
  const flows = mkt === 'ALL'
    ? d.flows && ['indiv', 'foreign', 'inst'].reduce((o, k) => ({ ...o, [k]: d.flows.reduce((s, f) => s + f[k], 0) }), {})
    : d.flows?.find((f) => f.market === mkt)
  const mini = [
    { label: '거래대금', main: `${d.amount.today}조`, sub: `/ 평소 ${d.amount.avg20}조`, fill: Math.min(100, (d.amount.today / (d.amount.avg20 * 1.5)) * 100) },
    { label: '코스피 1년 최고점 대비', main: pct(d.kospi.from_high_pct, 1), sub: '', fill: 100 + d.kospi.from_high_pct },
    { label: '코스닥 1년 최고점 대비', main: pct(d.kosdaq.from_high_pct, 1), sub: '', fill: 100 + d.kosdaq.from_high_pct },
  ]
  const avg = hist.data ? hist.data.score.reduce((a, x) => a + x, 0) / hist.data.score.length : null
  return (
    <section className="shell">
      <div className="shell-card">
        <div className="usage-head">
          <div>
            <b>{d.breadth_src === 'saved' ? '지난 장 마감' : live?.open ? '오늘 장 흐름' : '오늘 장 마감'}</b>
            <small>
              {d.breadth_src === 'saved' ? `${d.breadth_time} (실시간 목록을 못 받아 저장본)` : stamp(live) || d.breadth_time}
              {' '}· 코스피·코스닥 {num(b.up + b.flat + b.down)}종목
            </small>
          </div>
          <div className="seg">
            {Object.entries(MKT_NAME).map(([k, l]) => (
              <button key={k} className={mkt === k ? 'on' : ''} onClick={() => setMkt(k)}>{l}</button>
            ))}
          </div>
        </div>

        <div className="usage-big">
          <strong><CountNum value={b.up} /></strong>
          <span>/ {num(total)}종목 상승</span>
          <em>{Math.round(upPctN)}%</em>
        </div>
        <StackBar parts={parts} total={total} hover={hover} setHover={setHover} unit="종목" />

        <ul className="legend-rows" onMouseLeave={() => setHover(null)}>
          {parts.map((p) => (
            <li key={p.key} className={`clickable ${hover && hover !== p.key ? 'dim' : ''}`} onMouseEnter={() => setHover(p.key)}
              onClick={() => setMovers(p.key)} role="button" tabIndex={0} title={`${p.label} 목록 보기`}
              onKeyDown={(e) => e.key === 'Enter' && setMovers(p.key)}>
              <i style={{ background: p.color }} />
              <span>{p.label}</span>
              <b><CountNum value={p.value} /></b>
              <em>{total ? Math.round((p.value / total) * 100) : 0}%</em>
            </li>
          ))}
        </ul>
        {movers && <MoversModal group={movers} market={mkt} onClose={() => setMovers(null)}
          onStock={(c) => { setMovers(null); onStock(c) }} />}

        <div className="perday-head">
          <span>최근 30일 시장 분위기</span>
          {avg != null && <span>평균 <b>{Math.round(avg)}</b>점</span>}
        </div>
        {hist.data && (
          <DayBars
            dates={hist.data.dates}
            values={hist.data.score}
            format={(dt, v) => <>{dt.slice(5).replace('-', '.')} · <b>{Math.round(v)}점</b> {bandOf(v).name}</>}
          />
        )}

        <div className="mini3">
          {mini.map((m) => (
            <div key={m.label}>
              <small>{m.label}</small>
              <p><b>{m.main}</b> <span>{m.sub}</span></p>
              <div className="minibar"><span style={{ width: `${ready ? Math.max(0, Math.min(100, m.fill)) : 0}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
      <footer className="shell-foot">
        {flows ? (
          <span className="foot-flows">
            {[['개인', flows.indiv], ['외국인', flows.foreign], ['기관', flows.inst]].map(([k, v]) => (
              <span key={k}>{k} <b className={tone(v)}>{v > 0 ? '+' : ''}{num(v)}</b></span>
            ))}
            <small>억원{d.flows_date ? ` · ${mmdd(d.flows_date)} 마감` : ''}</small>
          </span>
        ) : <span className="muted">투자자별 매매 정보 없음</span>}
        <span className="muted">{MKT_NAME[mkt]} 기준</span>
      </footer>
    </section>
  )
}

const GROUP_NAME = { up: '오른 종목', flat: '보합', down: '내린 종목' }

// 등락 목록 보관: 지난 날짜는 바뀌지 않으니 계속, 오늘(실시간)은 30초만
const moversData = new Map()

const moversWait = new Map()

function loadMovers(url) {
  const hit = moversData.get(url)
  if (hit && (!hit.data.live || Date.now() - hit.at < 30000)) return Promise.resolve(hit.data)
  if (!moversWait.has(url)) {
    moversWait.set(url, fetch(url)
      .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(new Error(e.detail || r.status)))))
      .then((data) => { moversData.set(url, { data, at: Date.now() }); return data })
      .finally(() => moversWait.delete(url)))
  }
  return moversWait.get(url)
}

/** 보관된 값이 있으면 바로, 없으면 받는 동안 이전 날짜 목록을 흐리게 보여준다 */
function useMovers(url) {
  const [res, setRes] = useState({ url: null, data: null, error: null })
  useEffect(() => {
    let alive = true
    loadMovers(url).then((data) => alive && setRes({ url, data, error: null }))
      .catch((error) => alive && setRes((r) => ({ ...r, url, error })))
    return () => { alive = false }
  }, [url])
  const cached = moversData.get(url)?.data
  const data = cached ?? res.data
  const error = res.url === url ? res.error : null
  return { data: error ? null : data, error, loading: !data && !error, stale: !cached && res.url !== url }
}

/** 날짜별 오른·보합·내린 종목 목록 */
function MoversModal({ group: g0, market: m0, onClose, onStock }) {
  const [group, setGroup] = useState(g0)
  const [market, setMarket] = useState(m0)
  const [date, setDate] = useState('')
  const [shown, setShown] = useState(100)
  const res = useMovers(`/api/movers?date=${date}&market=${market}`)
  const d = res.data
  // 전날 목록도 미리 받아 ‹ 를 눌렀을 때 바로 보이게 한다
  const prevDay = d ? d.dates[d.dates.indexOf(d.date) - 1] : null
  useEffect(() => { if (prevDay) loadMovers(`/api/movers?date=${prevDay}&market=${market}`).catch(() => {}) }, [prevDay, market])
  const dates = d ? [...d.dates].reverse() : []
  const idx = d ? dates.indexOf(d.date) : -1
  const go = (dt) => { setDate(dt); setShown(100) }
  const rows = d?.rows[group] ?? []
  return (
    <Modal title="오른 종목 · 내린 종목" onClose={onClose} wide>
      <div className="movers-bar">
        <button className="btn sm-nav" disabled={!d || idx >= dates.length - 1} onClick={() => go(dates[idx + 1])} aria-label="전날">‹</button>
        <select value={d?.date ?? ''} onChange={(e) => go(e.target.value)} aria-label="날짜">
          {dates.map((dt) => <option key={dt} value={dt}>{dt.replace(/-/g, '.')}</option>)}
        </select>
        <button className="btn sm-nav" disabled={!d || idx <= 0} onClick={() => go(dates[idx - 1])} aria-label="다음 날">›</button>
        {d?.live && <span className="live on"><i />오늘 · 실시간</span>}
        <span className="seg">
          {Object.entries(MKT_NAME).map(([k, l]) => (
            <button key={k} className={market === k ? 'on' : ''} onClick={() => { setMarket(k); setShown(100) }}>{l}</button>
          ))}
        </span>
      </div>
      <div className="movers-tabs">
        {['up', 'flat', 'down'].map((k) => (
          <button key={k} className={`${k} ${group === k ? 'on' : ''}`} onClick={() => { setGroup(k); setShown(100) }}>
            {GROUP_NAME[k]} <b>{d ? num(d.counts[k]) : '–'}</b>
          </button>
        ))}
      </div>
      <Loading state={res}>
        {() => (
          <div className={`movers-list scroll ${res.stale ? 'stale' : ''}`}>
            <table className="tbl list">
              <thead><tr><th>#</th><th>종목명</th><th>종가</th><th>등락률</th><th>거래대금</th></tr></thead>
              <tbody>
                {rows.slice(0, shown).map((r, i) => (
                  <tr key={r.code} onClick={() => onStock(r.code)} title="종목 화면으로">
                    <td className="muted">{i + 1}</td>
                    <td><b>{r.name}</b><small className="mtag">{r.market === 'KOSPI' ? '코스피' : '코스닥'}</small></td>
                    <td>{num(r.close)}</td>
                    <td className={tone(r.change_pct)}>{pct(r.change_pct)}</td>
                    <td>{eokFmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="state">해당하는 종목이 없어요.</div>}
            {rows.length > shown && (
              <button className="btn more" onClick={() => setShown(shown + 100)}>더 보기 ({num(rows.length - shown)}개 남음)</button>
            )}
          </div>
        )}
      </Loading>
      <p className="note">오늘은 실시간 목록, 지난 날짜는 한국거래소(KRX) 기록이에요. 우선주와 스팩은 빼고 셌어요.</p>
    </Modal>
  )
}

/* ------------------------------------------------------------ 과거 검증 */
