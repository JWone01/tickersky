/** 투자매력도 패널: 특징 카드, 올린·깎은 항목, 순위 (App.jsx에서 나눔) */
import { useState } from 'react'
import { DialCone, IsoBars, IsoPie, MiniLine } from './charts.jsx'
import { pct, tone, useApi } from './lib.js'
import { arrow, signedWon } from './format.js'
import { CountNum, Grade } from './ui.jsx'

/** 특징 카드 (참고 영상 2): 어두운 카드, 모서리 괄호, 선택하거나 올리면 크림색 */
function FeatureCard({ no, title, active, onSelect, score, children }) {
  return (
    <button type="button" className={`fcard ${active ? 'on' : ''}`} onClick={onSelect} aria-pressed={active}>
      <span className="fcard-head"><b>{title}</b><small>{no}</small></span>
      <span className="fcard-body">
        <i className="br tl" /><i className="br tr" /><i className="br bl" /><i className="br brr" />
        {children}
      </span>
      <span className="fcard-score"><b><CountNum value={score} /></b><small>점</small></span>
    </button>
  )
}

// 각 항목 순위(0~100, 높을수록 좋음)를 쉬운 이름으로
const PART_NAMES = {
  fin: ['이익 대비 주가', '재산 대비 주가', '자기자본 대비 이익', '이익 증가', '배당'],
  chart: [null, '6개월 흐름', '코스피 대비 흐름', '거래량'], // 첫 칸(평균 주가선 배열)은 순위가 아닌 점수라 뺀다
}

/** 점수를 올린 항목과 깎은 항목 (등급이 높은데 약한 숫자가 보일 때 이유가 보이게) */
function StrongWeak({ a }) {
  const items = []
  for (const k of ['fin', 'chart']) {
    a[k]?.ranks?.forEach((v, i) => v != null && PART_NAMES[k][i] && items.push({ name: PART_NAMES[k][i], v }))
  }
  if (items.length < 2) return null
  items.sort((x, y) => y.v - x.v)
  const best = items.slice(0, 2), worst = items.slice(-2).reverse()
  const lvl = (v) => (v >= 50 ? `상위 ${Math.max(1, Math.round(100 - v))}%` : `하위 ${Math.max(1, Math.round(v))}%`)
  return (
    <p className="note strong-weak">
      점수를 올린 항목: {best.map((x) => <b key={x.name} className="sw-good">{x.name}({lvl(x.v)})</b>)}
      <br />점수를 깎은 항목: {worst.map((x) => <b key={x.name} className="sw-bad">{x.name}({lvl(x.v)})</b>)}
      <br /><small className="muted">등급은 여러 항목을 합친 상대 순위라, 약한 항목이 있어도 높게 나올 수 있어요.</small>
    </p>
  )
}

export function AttractPanel({ a, reasons, code }) {
  const [part, setPart] = useState(a?.fin ? 'fin' : 'chart')
  if (!a) {
    return <p className="note">이 종목은 투자매력도를 계산하는 대상(시가총액 상위 종목)에 들어 있지 않아요.</p>
  }
  const h = a.history
  const delta = h.length >= 2 ? h[h.length - 1].score - h[h.length - 2].score : null
  const cur = a[part] ?? a.chart
  const pctTxt = (v, dgt = 1) => (v == null ? '–' : pct(v, dgt))
  const rows = {
    fin: [
      ['ROE (자기자본 대비 이익)', cur.roe == null ? '–' : `${cur.roe.toFixed(1)}%`],
      ['이익 대비 주가 (PER)', cur.per ? `${cur.per.toFixed(1)}배` : '적자'],
      ['재산 대비 주가 (PBR)', cur.pbr ? `${cur.pbr.toFixed(2)}배` : '–'],
      ['배당수익률', cur.div == null ? '–' : `${cur.div.toFixed(2)}%`],
      ['주당순이익 1년 증가율', pctTxt(cur.eps_growth)],
    ],
    chart: [
      ['이동평균선 배열', cur.trend == null ? '–' : `${cur.trend}점`],
      ['6개월 흐름 (최근 한 달 제외)', pctTxt(cur.mom6)],
      ['코스피 대비 (3개월)', pctTxt(cur.rs3)],
      ['최근 거래량 (평소 대비)', cur.vol_ratio == null ? '–' : `${Math.round(cur.vol_ratio * 100)}%`],
    ],
    flow: [
      ['외국인 (전일)', signedWon(cur.foreign_1d)],
      ['기관 (전일)', signedWon(cur.inst_1d)],
      ['외국인 (최근 20일)', signedWon(cur.foreign_20d)],
      ['기관 (최근 20일)', signedWon(cur.inst_20d)],
      ['시가총액 대비 순매수 (20일)', cur.flow_pct == null ? '–' : pct(cur.flow_pct, 2)],
    ],
  }[part]

  return (
    <div className="attract">
      <p className="att-valid">
        <b>참고:</b> 같은 규칙으로 2015~2026년 매달 다시 계산해 보니, 점수 상위 20% 종목과 하위 20% 종목의 다음 달 수익률에 <b>뚜렷한 차이가 없었어요</b>.
        이 점수는 앞날을 맞히는 숫자가 아니라 지금의 재무·차트·수급을 한눈에 비교하는 상대 순위예요. <a href="#backtest">과거 검증 보기</a>
      </p>
      <div className="att-cards">
        <div>
          <small>점수</small>
          <b>{a.score}점</b>
          {delta != null && delta !== 0 && <em className={tone(delta)}>{arrow(delta)} {Math.abs(delta)}</em>}
        </div>
        <div><small>등급</small><Grade g={a.grade} size="lg" /></div>
        <div><small>전체 순위</small><b>{a.rank}위</b><em className="muted">/ {a.rank_of}종목</em></div>
      </div>
      <StrongWeak a={a} />
      {h.length >= 2
        ? <MiniLine data={h.map((x) => x.score)} unit="점" color="var(--accent)" />
        : <small className="muted">점수 변화 그래프는 날마다 기록이 쌓이면 나타나요.</small>}

      <h3>분석 점수</h3>
      <div className="fcards">
        {a.fin && (
          <FeatureCard no="001" title="재무 분석" active={part === 'fin'} onSelect={() => setPart('fin')} score={a.fin.score}>
            <IsoBars values={a.fin.ranks} labels={['PER', 'PBR', 'ROE', '이익↑', '배당']} />
          </FeatureCard>
        )}
        <FeatureCard no="002" title="차트 분석" active={part === 'chart'} onSelect={() => setPart('chart')} score={a.chart.score}>
          <DialCone score={a.chart.score} />
        </FeatureCard>
        {a.flow && (
          <FeatureCard no="003" title="수급 분석" active={part === 'flow'} onSelect={() => setPart('flow')} score={a.flow.score}>
            <IsoPie score={a.flow.score} />
          </FeatureCard>
        )}
      </div>
      <dl className="att-rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>

      {reasons?.length > 0 && (
        <>
          <h3>최근 주가 흐름</h3>
          <ul className="brief">{reasons.map((x) => <li key={x}>{x}</li>)}</ul>
        </>
      )}
      <AttractRank code={code} />
      <p className="note">
        점수는 시가총액 상위 종목끼리 비교한 상대 순위예요. 계산 규칙은 공개돼 있고,
        앞으로의 주가를 예측하거나 매매를 권하지 않아요.
      </p>
    </div>
  )
}

/** 투자매력도 순위: 상위 10종목과 이 종목 앞뒤 */
function AttractRank({ code }) {
  const { data: d } = useApi(`/api/rank/attract?code=${code}&limit=10`)
  if (!d) return null
  const inTop = d.top.some((x) => x.code === code)
  const Row = ({ x }) => (
    <li className={x.code === code ? 'mine' : ''}>
      <button onClick={() => { location.hash = `#stocks/${x.code}` }}>
        <span className={`rk ${x.rank <= 3 ? 'hot' : ''}`}>{x.rank}</span>
        <b>{x.name}</b>
        <Grade g={x.grade} />
        <span className="ar-score">{x.score}점</span>
        <em className={tone(x.ret20)}>한 달 {pct(x.ret20, 1)}</em>
      </button>
    </li>
  )
  return (
    <>
      <h3>투자매력도 순위 <small className="muted">{d.total}종목 · {d.asof} 마감</small></h3>
      <ol className="att-rank">
        {d.top.map((x) => <Row key={x.code} x={x} />)}
        {!inTop && d.near.length > 0 && <li className="gap">⋯</li>}
        {!inTop && d.near.map((x) => <Row key={x.code} x={x} />)}
      </ol>
    </>
  )
}
