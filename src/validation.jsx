import { bandOf, num, pct, tone, useApi } from './lib.js'

const fmt = (v) => (v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(2))

/** 과거 검증 탭: 점수가 '지금의 분위기'를 제대로 재는지, 기존 점수와 새 점수(해외 방식 참고)를 나란히 비교 */
export function ValidationPanel() {
  const { data: v, error } = useApi('/api/validation')
  if (error || !v) return null
  const t1 = v.v1.validity.test, t2 = v.v2.validity.test
  const evs = v.v1.events.map((e, i) => ({ ...e, v2: v.v2.events[i] }))
  const rows = [
    ['시장이 고점에서 빠질수록 점수도 낮아졌나', t1.corr_drawdown, t2.corr_drawdown, '1에 가까울수록 좋아요'],
    ['시장이 출렁일수록 점수가 낮아졌나', t1.corr_vol, t2.corr_vol, '−1에 가까울수록 좋아요'],
    ['최근 한 달 오를수록 점수도 높아졌나', t1.corr_ret20, t2.corr_ret20, '1에 가까울수록 좋아요'],
  ]
  const better = (a, b, neg) => (neg ? b < a : b > a)
  const using = v.version === 'v2' ? '새 점수' : '기존 점수'
  const fx = v.fx_check, be = v.breadth_error
  return (
    <>
      <section className="card wide">
        <h2>점수가 지금의 분위기를 제대로 재고 있을까요?</h2>
        <p className="note">
          앞날을 맞히는지와 별개로, 시장이 실제로 빠지거나 출렁일 때 점수가 그만큼 낮아지는지 확인했어요.
          점수를 만들 때 쓰지 않은 <b>2021년 이후</b> 기간으로 비교했어요. 새 점수는 미국 CNN 공포·탐욕 지수의 구조를 참고해 지표를 8개로 늘린 점수예요.
        </p>
        <div className="scroll-x">
          <table className="tbl val-tbl">
            <thead><tr><th>확인한 것</th><th>기존 점수 (5개 지표)</th><th>새 점수 (8개 지표)</th><th>읽는 법</th></tr></thead>
            <tbody>
              {rows.map(([label, a, b, how], i) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{fmt(a)}</td>
                  <td className={better(a, b, i === 1) ? 'val-win' : ''}>{fmt(b)}</td>
                  <td className="muted">{how}</td>
                </tr>
              ))}
              <tr>
                <td>큰 사건 때 맞는 쪽을 가리켰나</td>
                <td>{v.hits.v1} / {v.hits.total}</td>
                <td className={v.hits.v2 > v.hits.v1 ? 'val-win' : ''}>{v.hits.v2} / {v.hits.total}</td>
                <td className="muted">폭락 땐 공포, 과열 땐 탐욕</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="val-verdict">
          지금 홈의 점수는 <b>{using}</b>예요.
          {v.adopt_v2
            ? ' 새 점수가 미리 정한 기준(2021년 이후 하락과 같이 움직인 정도와 사건 적중 수 모두 기존 이상)을 통과했어요.'
            : ' 새 점수가 미리 정한 기준을 넘지 못해 기존 점수를 그대로 써요.'}
          {' '}두 점수가 같은 단계였던 날은 {v.agreement.same_band_pct}%예요.
        </p>
      </section>

      <section className="card wide">
        <h2>큰 사건 때 점수는 어땠나요?</h2>
        <div className="scroll-x">
          <table className="tbl val-tbl">
            <thead><tr><th>사건</th><th>날짜</th><th>기대</th><th>기존 점수</th><th>새 점수</th></tr></thead>
            <tbody>
              {evs.map((e) => (
                <tr key={e.name}>
                  <td>{e.name}</td>
                  <td>{e.date}</td>
                  <td>{e.side === 'fear' ? '공포' : '탐욕'}</td>
                  {[e, e.v2].map((x, i) => (
                    <td key={i}>
                      {x ? <><span className="band sm" style={{ background: bandOf(x.score).color }}>{x.band}</span> {num(x.score)} {x.hit ? '✓' : '✗'}</> : '–'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">사건 날짜 앞뒤 열흘 안에서 가장 낮은(공포) 또는 가장 높은(탐욕) 점수예요. 공포는 40점 아래, 탐욕은 60점 이상이면 ✓예요.</p>
      </section>

      <section className="card wide">
        <h2>오차와 환율도 함께 확인했어요</h2>
        <div className="val-cards">
          {be && (
            <div className="val-card">
              <b>오르는 종목 수, 일부만 세면 얼마나 틀릴까</b>
              <p>시가총액 큰 약 180종목만 센 비율과 전체 종목을 센 비율은 하루 평균 <b>{be.mean_abs_diff_pctp}%p</b> 달랐어요.
                새 점수는 상장폐지된 종목까지 포함한 전체 종목으로 세요.</p>
            </div>
          )}
          {fx && (
            <>
              <div className="val-card">
                <b>외국인 눈으로 본 코스피</b>
                <p>최근 1년 코스피는 원화로 <b className={tone(fx.kospi_1y_krw_pct)}>{pct(fx.kospi_1y_krw_pct, 1)}</b>,
                  달러로 바꾸면 <b className={tone(fx.kospi_1y_usd_pct)}>{pct(fx.kospi_1y_usd_pct, 1)}</b>예요.
                  한 달 수익률 기준으로 둘은 평균 {fx.krw_vs_usd_return_gap_avg_pctp}%p 차이가 나요.</p>
              </div>
              <div className="val-card">
                <b>환율과 외국인 매매</b>
                <p>달러가 비싸진 달에 외국인은 {fx.corr_fx_foreign < 0 ? '주로 팔았어요' : '주로 샀어요'}
                  (같이 움직인 정도 {fmt(fx.corr_fx_foreign)}, 2014년 이후). 그래서 새 점수는 원화 가치를 지표 하나로 넣었어요.</p>
              </div>
            </>
          )}
        </div>
      </section>
    </>
  )
}
