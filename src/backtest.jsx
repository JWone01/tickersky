/** 과거 검증 탭 (App.jsx에서 나눔) */
import { ValidationPanel } from './validation.jsx'
import { AttractValidation } from './attractval.jsx'
import { BANDS, num, pct, tone, useApi } from './lib.js'
import { Loading } from './ui.jsx'

export function Backtest() {
  const bt = useApi('/api/backtest')
  return (
    <Loading state={bt}>
      {(d) => {
        const base = d.rows.find((r) => r.band.startsWith('전체'))
        const bands = d.rows.filter((r) => r !== base)
        const max = Math.max(...d.rows.map((r) => Math.abs(r.avg20)))
        return (
          <div className="grid">
            <ValidationPanel />
            <AttractValidation />
            <section className="card wide">
              <h2>분위기 점수, 앞날과 관계가 있었을까요?</h2>
              <p className="note">
                {d.start.slice(0, 4)}년부터 지금까지 매일의 분위기를 다섯 단계로 나누고, 그 뒤 한 달 동안 코스피가 평균 얼마나 움직였는지 정리했어요.
              </p>
              <div className="bt-bars">
                {d.rows.map((r) => {
                  const b = BANDS.find((x) => x.name === r.band)
                  return (
                    <div key={r.band} className="bt-row">
                      <span className="bt-label">{r === base ? '평소 (전체 평균)' : r.band}</span>
                      <div className="bt-track">
                        <span style={{ width: `${(Math.abs(r.avg20) / max) * 100}%`, background: b?.color ?? 'var(--muted)' }} />
                      </div>
                      <b className={tone(r.avg20)}>{pct(r.avg20, 1)}</b>
                    </div>
                  )
                })}
              </div>
              <small className="muted">막대: 한 달 뒤 코스피 평균 등락률</small>
            </section>

            <section className="card wide">
              <h2>기간별로 보기</h2>
              <div className="scroll">
                <table className="tbl">
                  <thead>
                    <tr><th>분위기</th><th>일수</th><th>일주일 뒤</th><th>한 달 뒤</th><th>석 달 뒤</th><th>한 달 뒤 오른 확률</th><th>평소와 차이</th></tr>
                  </thead>
                  <tbody>
                    {[...bands, base].map((r) => (
                      <tr key={r.band} className={r === base ? 'base' : ''}>
                        <td>{r === base ? '평소 (전체 평균)' : r.band}</td>
                        <td>{num(r.days)}일</td>
                        <td className={tone(r.avg5)}>{pct(r.avg5, 1)}</td>
                        <td className={tone(r.avg20)}>{pct(r.avg20, 1)}</td>
                        <td className={tone(r.avg60)}>{pct(r.avg60, 1)}</td>
                        <td>{r.win20.toFixed(0)}%</td>
                        <td>{r === base ? '–' : <span className={`tag ${r.clear ? 'clear' : ''}`}>{r.clear ? '뚜렷함' : '우연 범위'}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note">
                <b>우연 범위</b>: 평소와 차이가 있긴 하지만, 같은 크기의 차이가 우연히도 충분히 생길 수 있다는 뜻이에요.
                {bands.every((r) => !r.clear) && ' 지금까지는 어느 분위기 구간도 평소와 뚜렷하게 다르지 않았어요. 점수는 앞날을 맞히는 도구가 아니라 지금 분위기를 요약하는 도구로 봐 주세요.'}
              </p>
              <p className="note">과거 성과가 앞으로의 결과를 보장하지는 않아요.</p>
            </section>
          </div>
        )
      }}
    </Loading>
  )
}

/* ------------------------------------------------------------ 종목 (목록 + 상세) */
