/** 종목 뉴스·공시 패널 (이 종목·그룹·업종) (App.jsx에서 나눔) */
import { useState } from 'react'
import { pct, tone, usePolling } from './lib.js'
import { ago, isFresh } from './format.js'
import { Loading } from './ui.jsx'

const NEWS_SCOPES = [['stock', null], ['group', '그룹'], ['industry', '업종'], ['disc', '공시'], ['rank', '순위']]

export function NewsPanel({ code, name, onPick }) {
  const [scope, setScope] = useState('stock') // stock · group · industry · disc
  const news = usePolling(scope === 'disc' ? `/api/disclosure/${code}`
    : scope === 'rank' ? '/api/news/rank?size=20' : `/api/news/${code}?scope=${scope}`)
  const group = news.data?.group
  const ind = news.data?.industry
  return (
    <div className="news-pane">
      <div className="seg full">
        {NEWS_SCOPES.map(([v, l]) => (
          <button key={v} className={scope === v ? 'on' : ''} onClick={() => setScope(v)}>{l ?? (name || '이 종목')}</button>
        ))}
      </div>
      {scope === 'group' && news.data && !news.data.companies && (
        <p className="note">{name}은(는) 묶어 볼 그룹 정보가 없어요. 이 종목 뉴스만 보여 드려요.</p>
      )}
      {scope === 'industry' && news.data && !ind && (
        <p className="note">{name}은(는) 업종 정보가 없어요. 이 종목 뉴스만 보여 드려요.</p>
      )}
      {scope === 'industry' && ind && (
        <p className="note ind-head">
          <b>{ind.name}</b> 업종 {ind.count}종목 · 오늘 <b className={tone(ind.change_pct)}>{pct(ind.change_pct)}</b>
          {' '}(<span className="up">{ind.up} 오름</span> · <span className="down">{ind.down} 내림</span>)
        </p>
      )}
      {(scope === 'group' || scope === 'industry') && news.data?.companies && (
        <div className="chips affil">
          <small className="muted">{scope === 'group' ? `${group} 그룹 ${news.data.companies.length}개사` : '시가총액 상위'}</small>
          {news.data.companies.map((c) => (
            <button key={c.code} className={c.code === code ? 'on' : ''} onClick={() => onPick(c.code)}>{c.name}</button>
          ))}
        </div>
      )}
      {scope === 'rank' && news.data && <p className="note">지금 많이 본 경제 뉴스 순위예요 ({news.data.updated} 기준). {name} 관련 뉴스는 강조돼요.</p>}
      {scope === 'rank' ? (
        <Loading state={news}>
          {(d) => !d.items.every((it) => it.rank) ? <div className="state">불러오는 중…</div> : (
            <ol className="rank-news scroll">
              {d.items.map((it) => (
                <li key={it.url} className={it.related.some((r) => r.code === code) ? 'mine' : ''}>
                  <span className={`rk ${it.rank <= 3 ? 'hot' : ''}`}>{it.rank}</span>
                  <div>
                    <a href={it.url} target="_blank" rel="noopener noreferrer">{it.title}</a>
                    <div className="news-meta">
                      {it.related.map((r) => (
                        <button key={r.code} className="co-chip" onClick={() => onPick(r.code)}>
                          {r.name} <em className={tone(r.change_pct)}>{pct(r.change_pct, 1)}</em>
                        </button>
                      ))}
                      <span>{it.office}</span><time>{ago(it.time)}</time>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Loading>
      ) : (
      <Loading state={news}>
        {(d) => (
          <ul className="news-list scroll">
            {d.items.map((it) => (
              <li key={it.id} className={isFresh(it.time) ? 'fresh' : ''}>
                <a href={it.url} target="_blank" rel="noopener noreferrer">
                  {isFresh(it.time) && <span className="new-tag">NEW</span>}
                  <b>{it.title}</b>
                </a>
                <div className="news-meta">
                  {it.companies?.map((c) => (
                    <button key={c.code} className="co-chip" onClick={() => onPick(c.code)}>{c.name}</button>
                  ))}
                  <span>{it.office ?? it.author}</span>
                  <time title={it.time}>{ago(it.time)}</time>
                </div>
              </li>
            ))}
            {!d.items.length && <div className="state">아직 소식이 없어요.</div>}
          </ul>
        )}
      </Loading>
      )}
      <p className="note">1분마다 새로 불러와요. 30분 안에 올라온 소식에는 NEW가 붙어요. 출처: 네이버 금융</p>
    </div>
  )
}

/* ------------------------------------------------------------ 주주 채팅 */
