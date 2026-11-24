import { MiniLine } from './charts.jsx'
import { num, pct, tone } from './lib.js'

/** 홈: 환율과 외국인 투자자. 원화가 약해지면(환율 상승) 외국인에게 환율 손해가 생긴다 */
export function FxCard({ fx, onOpen }) {
  if (!fx) return null
  const f = fx.foreign_today
  return (
    <section className="card fx-card">
      <h2>환율과 외국인 <small className="muted">{fx.date} · {fx.source} · 통화를 누르면 실시간 차트</small></h2>
      <ul className="fx-rows">
        {fx.items.map((x) => (
          <li key={x.key} className="clickable" role="button" tabIndex={0} title={`${x.name} 환율 화면으로`}
            onClick={() => onOpen?.(x.key)} onKeyDown={(e) => e.key === 'Enter' && onOpen?.(x.key)}>
            <div className="fx-name"><b>{x.name}</b><small className="muted">{x.unit}</small></div>
            <div className="fx-price">
              <b>{num(x.price, 2)}<small>원</small></b>
              <em className={tone(x.change_pct)}>{pct(x.change_pct)}</em>
            </div>
            <div className="fx-spark"><MiniLine data={x.series} height={36} color={x.month_pct >= 0 ? 'var(--up)' : 'var(--down)'} /></div>
            <small className="fx-month">한 달 <b className={tone(x.month_pct)}>{pct(x.month_pct, 1)}</b></small>
          </li>
        ))}
      </ul>
      <p className="fx-note">{fx.note}</p>
      <p className="note">
        {f && <>오늘({f.date.slice(5).replace('-', '.')}) 외국인은 <b className={tone(f.amount)}>{f.amount >= 0 ? '+' : ''}{num(f.amount)}억원</b> {f.amount >= 0 ? '순매수' : '순매도'}했어요. </>}
        달러인덱스 {num(fx.dxy.price, 2)} (<span className={tone(fx.dxy.change_pct)}>{pct(fx.dxy.change_pct)}</span>) · 환율이 오르면 원화가 약해졌다는 뜻이에요.
      </p>
    </section>
  )
}
