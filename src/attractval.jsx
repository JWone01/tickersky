import { useApi } from './lib.js'

const pc = (v, d = 1) => {
  if (v == null) return '–'
  const t = (v * 100).toFixed(d)
  return Number(t) === 0 ? `${(0).toFixed(d)}%` : `${v > 0 ? '+' : ''}${t}%`
}
const GROUPS = [['q5', '점수 상위 20%'], ['q4', '상위 20~40%'], ['q3', '중간'], ['q2', '하위 20~40%'], ['q1', '점수 하위 20%']]
const COLORS = { q5: 'var(--accent)', q4: '#f59e0b', q3: 'var(--muted)', q2: '#f4b49f', q1: '#ed836a', kospi: 'var(--text)' }
const PARTS = [['fin_score', '재무만 (PER·PBR·ROE·이익 증가·배당)'], ['chart_score', '차트만 (추세·6개월 흐름·상대 강도·거래)'], ['flow_score', '수급만 (외국인·기관 순매수)']]

/** 누적 가치 선 (로그 눈금): 상위·하위 묶음과 코스피 */
function Curves({ c }) {
  const W = 640, H = 220, P = { l: 40, r: 70, t: 10, b: 22 }
  const keys = ['q5', 'q3', 'q1', 'kospi']
  const all = keys.flatMap((k) => c[k])
  const lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all))
  const n = c.dates.length
  const X = (i) => P.l + (i / (n - 1)) * (W - P.l - P.r)
  const Y = (v) => P.t + (1 - (Math.log(v) - lo) / (hi - lo || 1)) * (H - P.t - P.b)
  const ticks = [0.5, 1, 2, 4, 8].filter((v) => Math.log(v) >= lo - 0.01 && Math.log(v) <= hi + 0.01)
  const years = c.dates.map((d, i) => [d.slice(0, 4), i]).filter(([y], i, a) => i === 0 || y !== a[i - 1][0]).filter((_, i) => i % 2 === 0)
  const label = { q5: '상위 20%', q3: '중간', q1: '하위 20%', kospi: '코스피' }
  // 오른쪽 끝 이름표가 겹치지 않게 위에서부터 13px 이상 띄운다
  const ys = {}
  ;[...keys].sort((a, b) => Y(c[a][n - 1]) - Y(c[b][n - 1])).forEach((k, i, arr) => {
    const y = Y(c[k][n - 1])
    ys[k] = i === 0 ? y : Math.max(y, ys[arr[i - 1]] + 13)
  })
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="av-chart" role="img" aria-label="점수 묶음별 누적 가치">
      {ticks.map((v) => (
        <g key={v}><line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" /><text x={P.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{v}배</text></g>
      ))}
      {years.map(([y, i]) => <text key={y} x={X(i)} y={H - 6} fontSize="11" fill="var(--muted)" textAnchor="middle">{y}</text>)}
      {keys.map((k) => (
        <g key={k}>
          <polyline fill="none" stroke={COLORS[k]} strokeWidth={k === 'q5' || k === 'q1' ? 2.2 : 1.4} strokeDasharray={k === 'kospi' ? '4 3' : undefined}
            points={c[k].map((v, i) => `${X(i)},${Y(v)}`).join(' ')} />
          <text x={W - P.r + 6} y={ys[k] + 4} fontSize="11" fill={COLORS[k]}>{label[k]}</text>
        </g>
      ))}
    </svg>
  )
}

/** 과거 검증 탭: 투자매력도 점수가 과거에 의미가 있었는지 (기준은 결과를 보기 전에 정함) */
export function AttractValidation() {
  const { data: v } = useApi('/api/validation/attract')
  if (!v) return null
  const ok = v.verdict
  const verdicts = [
    ['구분력', ok.h1, `상위 − 하위 월평균 ${pc(v.spread.mean, 2)}, t값 ${v.spread.t.toFixed(2)} (기준 2.0 이상)`],
    ['위험', ok.h2, `상위 묶음 변동성 ${pc(v.top.vol, 0).replace('+', '')}·최대 하락 ${pc(v.top.mdd, 0)} vs 하위 ${pc(v.bottom.vol, 0).replace('+', '')}·${pc(v.bottom.mdd, 0)}`],
    ['꾸준함', ok.h3, `상위 묶음이 대상 전체보다 높았던 달 ${(v.hit * 100).toFixed(0)}% (기준 55% 이상)`],
  ]
  return (
    <section className="card wide av">
      <h2>투자매력도 점수는 과거에 의미가 있었을까요?</h2>
      <p className="note">
        {v.from.slice(0, 7).replace('-', '.')}부터 {v.asof.slice(0, 7).replace('-', '.')}까지 <b>{v.months}개월</b> 동안 매달 말, 지금 화면과 같은 규칙으로
        그때의 시가총액 상위 종목(평균 {Math.round(v.avg_n)}종목, 그 뒤 상장폐지된 종목 포함)의 점수를 다시 계산했어요.
        점수 순으로 다섯 묶음으로 나눠 <b>다음 한 달</b> 수익률을 비교했고, 통과 기준은 결과를 보기 전에 정했어요.
      </p>
      <ul className="av-verdict">
        {verdicts.map(([k, pass, t]) => (
          <li key={k} className={pass ? 'pass' : 'fail'}><b>{k} {pass ? '통과' : '기준 미달'}</b><small>{t}</small></li>
        ))}
      </ul>
      <div className="av-grid">
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>묶음 (다음 달)</th><th>연 수익률</th><th>연 변동성</th><th>최대 하락</th></tr></thead>
            <tbody>
              {GROUPS.map(([k, l]) => (
                <tr key={k}><td><i className="av-dot" style={{ background: COLORS[k] }} />{l}</td>
                  <td>{pc(v.groups[k].cagr)}</td><td>{pc(v.groups[k].vol, 0).replace('+', '')}</td><td>{pc(v.groups[k].mdd, 0)}</td></tr>
              ))}
              <tr className="base"><td>대상 전체 (같은 금액씩)</td><td>{pc(v.all.cagr)}</td><td>{pc(v.all.vol, 0).replace('+', '')}</td><td>{pc(v.all.mdd, 0)}</td></tr>
              <tr><td>코스피 지수</td><td>{pc(v.kospi.cagr)}</td><td>{pc(v.kospi.vol, 0).replace('+', '')}</td><td>{pc(v.kospi.mdd, 0)}</td></tr>
            </tbody>
          </table>
        </div>
        <Curves c={v.curve} />
      </div>
      <h3 className="av-h3">어느 분석이 차이를 만들었나 (참고, 판정에 쓰지 않음)</h3>
      <ul className="av-parts">
        {PARTS.filter(([k]) => v.parts[k]).map(([k, l]) => (
          <li key={k}><span>{l}</span><b>{pc(v.parts[k].spread, 2)}</b><small>상위 − 하위 월평균 · t값 {v.parts[k].t.toFixed(2)}</small></li>
        ))}
      </ul>
      <p className="note">
        기간을 나눠 보면 2015~2020년 상위 − 하위 월평균 {pc(v.periods['2015-2020'].spread, 2)}(t값 {v.periods['2015-2020'].t.toFixed(2)}),
        2021년 이후 {pc(v.periods['2021-'].spread, 2)}(t값 {v.periods['2021-'].t.toFixed(2)})였어요.
        수수료·세금은 빼지 않았고, 매달 묶음을 다시 짠다고 가정한 계산이에요. 지난 결과가 앞으로도 같다는 보장은 없고, 특정 종목을 사거나 팔라는 뜻이 아니에요.
      </p>
    </section>
  )
}
