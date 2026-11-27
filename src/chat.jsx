/** 주주 실시간 채팅 패널과 보유 등록 폼 (App.jsx에서 나눔) */
import { useEffect, useRef, useState } from 'react'
import { SourceBadge, useAuth } from './auth.jsx'
import { num, pct, tone, usePolling } from './lib.js'

// 익명 이름마다 고정된 색 (생방송 채팅처럼 닉네임 색으로 구분)
const nickColor = (anon) => `hsl(${(parseInt(anon, 16) || 0) % 360} 70% 62%)`

/** 최근 60초 채팅 속도 막대 */
function ChatPulse({ bins }) {
  const max = Math.max(4, ...bins)
  return (
    <svg className="chat-pulse" viewBox="0 0 120 22" preserveAspectRatio="none" aria-hidden="true">
      {bins.map((v, i) => (
        <rect key={i} x={i * 2} y={22 - (v / max) * 20} width="1.4" height={(v / max) * 20 + 0.01} />
      ))}
    </svg>
  )
}

export function ChatPanel({ code, name, live, price }) {
  const auth = useAuth()
  const h = auth.holdingOf(code)
  const isAdmin = !!auth.user?.is_admin
  const [text, setText] = useState('')
  const listRef = useRef(null)
  const [editing, setEditing] = useState(false)
  const [readUpTo, setReadUpTo] = useState(null) // 위로 올려 볼 때 마지막으로 본 글 id. null이면 맨 아래를 따라감

  const count = live.messages.length
  const lastId = live.messages[count - 1]?.id
  const stuck = readUpTo == null
  const unread = stuck ? 0 : live.messages.filter((m) => m.id > readUpTo).length
  useEffect(() => {
    const el = listRef.current
    if (el && stuck) el.scrollTop = el.scrollHeight
  }, [lastId, stuck])

  const onScroll = (e) => {
    const el = e.currentTarget
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (atBottom) setReadUpTo(null)
    else if (stuck) setReadUpTo(lastId ?? 0)
  }
  const jump = () => {
    const el = listRef.current
    el.scrollTop = el.scrollHeight
    setReadUpTo(null)
  }
  const submit = (e) => {
    e.preventDefault()
    if (!text.trim()) return
    live.send(text)
    setText('')
    jump()
  }
  const hide = (id) => fetch(`/api/admin/chat/${id}`, { method: 'DELETE' })
  const reportChat = async (id) => {
    if (!confirm('이 글을 신고할까요? 서로 다른 3명이 신고하면 가려져요.')) return
    await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'chat', target_id: id, reason: '채팅 신고' }) })
  }
  // 이 사람 글 안 보기: 지금 화면에서 바로 빼고, 서버는 이후 이 사람의 채팅을 나에게 보내지 않는다
  const [muted, setMuted] = useState(() => new Set())
  const blockChat = async (m) => {
    if (!confirm(`익명${m.anon.slice(0, 4)} 님의 채팅·글을 내 화면에서 뺄까요? 상대에게는 알리지 않아요. 내 계정에서 다시 볼 수 있어요.`)) return
    const r = await fetch('/api/me/blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'chat', target_id: m.id }) })
    if (r.ok) setMuted((s) => new Set(s).add(m.anon))
  }
  const perMin = live.activity.reduce((a, b) => a + b, 0)
  const myRet = h && price ? (price / h.avg_price - 1) * 100 : null
  const canWrite = auth.user && (h || isAdmin) && !editing
  const holders = usePolling(`/api/holders/${code}`, 60000).data?.holders

  return (
    <section className="chat live-chat">
      <div className="chat-head">
        <span className="live-pill">LIVE</span>
        <h3>{name} 주주 채팅</h3>
        <span className="chat-stat">
          {holders > 0 && <>주주 <b>{num(holders)}</b>명 · </>}<b>{num(live.info.viewers)}</b>명 시청 · 분당 <b>{num(perMin)}</b>개
        </span>
        <ChatPulse bins={live.activity} />
      </div>
      {live.info.demo && <p className="demo-note">데모 대화가 켜져 있어요. 자동으로 만든 체험용 글이 섞여 있어요.</p>}

      <div className="chat-wrap">
        <div className="chat-list" ref={listRef} onScroll={onScroll}>
          {count === 0 && <div className="state">아직 대화가 없어요. 첫 글을 남겨 보세요.</div>}
          {live.messages.filter((m) => !muted.has(m.anon)).map((m) => (
            <div key={m.id} className={`line ${m.anon === live.info.me ? 'mine' : ''} ${m.admin ? 'admin' : ''}`}>
              <time>{m.time}</time>
              {m.admin
                ? <b className="nick staff">운영자</b>
                : <b className="nick" style={{ color: nickColor(m.anon) }}>익명{m.anon.slice(0, 4)}</b>}
              {!m.admin && <span className="qty">{num(m.qty)}주</span>}
              {m.ret_pct != null && <span className={`ret ${tone(m.ret_pct)}`}>{pct(m.ret_pct, 1)}</span>}
              {m.verified && <span className="vmark" title="증권사 확인">✔</span>}
              <span className="txt">{m.text}</span>
              {isAdmin && <button className="hide" onClick={() => hide(m.id)} aria-label="이 글 숨기기">숨기기</button>}
              {auth.user && !isAdmin && !m.admin && m.anon !== live.info.me && (
                <>
                  <button className="hide" onClick={() => reportChat(m.id)} aria-label="이 글 신고">신고</button>
                  <button className="hide" onClick={() => blockChat(m)} aria-label="이 사람 글 안 보기">안 보기</button>
                </>
              )}
            </div>
          ))}
        </div>
        {!stuck && unread > 0 && <button className="new-msgs" onClick={jump}>새 글 {unread > 99 ? '99+' : unread}개 ↓</button>}
      </div>
      {live.error && <p className="form-err chat-err">{live.error}</p>}

      {!auth.user ? (
        <div className="chat-cta">
          <span>주주 채팅은 회원만 쓸 수 있어요. 아이디는 채팅에 나오지 않아요.</span>
          <button className="btn primary" onClick={() => auth.open('login')}>로그인 / 회원가입</button>
        </div>
      ) : !canWrite ? (
        <HoldingForm code={code} h={h} price={price} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="chat-me">
            {h ? (
              <>
                <span>나: <b>익명{live.info.me?.slice(0, 4)}</b> · {num(h.qty)}주 · 평균 {num(h.avg_price)}원 ·
                  지금 <b className={tone(myRet)}>{pct(myRet, 1)}</b></span>
                <SourceBadge source={h.source} />
                {h.source !== 'kis' && <button className="btn link sm" onClick={() => setEditing(true)}>수정</button>}
              </>
            ) : <span>관리자로 쓰면 <b>운영자</b>로 표시돼요</span>}
          </div>
          <form className="chat-input" onSubmit={submit}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200}
              placeholder="채팅을 입력하세요 (링크·연락처는 쓸 수 없어요)" />
            <button className="btn primary" disabled={!live.info.connected}>보내기</button>
          </form>
        </>
      )}
    </section>
  )
}

function HoldingForm({ code, h, price, onDone }) {
  const auth = useAuth()
  const [qty, setQty] = useState(h?.qty ?? '')
  const [avg, setAvg] = useState(h?.avg_price ?? (price ? Math.round(price) : ''))
  const [err, setErr] = useState(null)
  const save = async (e) => {
    e.preventDefault()
    try { await auth.saveHolding(code, qty, avg); onDone() } catch (x) { setErr(x.message) }
  }
  return (
    <form className="holding-form" onSubmit={save}>
      <p className="note">이 종목을 가지고 있으면 수량과 평균 단가를 적어 주세요. 채팅에 수량과 수익률이 익명으로 표시돼요.
        증권사를 연결하면 <b>증권사 확인</b> 표시가 붙어요.</p>
      <div className="row">
        <label>수량<input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} required /></label>
        <label>평균 단가(원)<input type="number" min="1" value={avg} onChange={(e) => setAvg(e.target.value)} required /></label>
        <button className="btn primary">등록</button>
        {h && <button type="button" className="btn link sm" onClick={onDone}>취소</button>}
        <button type="button" className="btn link sm" onClick={() => auth.open('account')}>증권사 연결</button>
      </div>
      {err && <p className="form-err">{err}</p>}
    </form>
  )
}
