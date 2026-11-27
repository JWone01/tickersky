import { useEffect, useState } from 'react'
import { Modal, useAuth } from './auth.jsx'
import { num, useApi } from './lib.js'

const send = async (path, method = 'POST', body) => {
  const r = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : '입력 내용을 다시 확인해 주세요')
  return d
}

const BOARDS = [['', '전체'], ['hot', '인기글'], ['free', '자유 게시판']]

/** 커뮤니티 탭: 글 목록 · 글 보기 */
export function BoardPage({ id, onOpen, onStock }) {
  const [board, setBoard] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [writing, setWriting] = useState(false)
  const [tick, setTick] = useState(0)

  if (id) return <section className="card board-card"><PostView id={id} onBack={() => onOpen(null)} onStock={onStock} /></section>

  const path = `/api/posts?sort=${board === 'hot' ? 'hot' : 'new'}&code=${board === 'free' ? 'free' : ''}&q=${encodeURIComponent(query)}`
  return (
    <section className="card board-card">
      <div className="board-head">
        <h2>커뮤니티</h2>
        <span className="seg">
          {BOARDS.map(([v, l]) => <button key={v} className={board === v ? 'on' : ''} onClick={() => setBoard(v)}>{l}</button>)}
        </span>
      </div>
      <div className="board-tools">
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q) }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·내용 검색" aria-label="글 검색" />
        </form>
        <WriteButton onClick={() => setWriting(true)} />
      </div>
      <PostList path={path} tick={tick} onOpen={onOpen} showStock
        empty={query ? '찾는 글이 없어요' : board === 'hot' ? '최근 일주일 동안 추천받은 글이 없어요' : '아직 글이 없어요. 첫 글을 써 주세요'} />
      {writing && <WriteModal onClose={() => setWriting(false)} onDone={(pid) => { setWriting(false); setTick((n) => n + 1); onOpen(pid) }} />}
    </section>
  )
}

function WriteButton({ onClick }) {
  const a = useAuth()
  return <button className="btn primary" onClick={() => (a.user ? onClick() : a.open('login'))}>글쓰기</button>
}

/** 글 목록 (커뮤니티 탭 · 종목 토론 · 홈 인기글이 같이 쓴다) */
export function PostList({ path, tick = 0, onOpen, showStock = false, empty = '아직 글이 없어요', compact = false }) {
  const { data, loading } = useApi(path, [tick])
  if (loading && !data) return <div className="state">불러오는 중…</div>
  if (!data?.items.length) return <p className="note board-empty">{empty}</p>
  return (
    <ul className={`post-rows ${compact ? 'compact' : ''}`}>
      {data.items.map((p) => (
        <li key={p.id}>
          <button onClick={() => onOpen(p.id)}>
            <span className="pr-title">
              {showStock && p.code && <span className="stock-chip">{p.name ?? p.code}</span>}
              {p.title}
              {p.comments > 0 && <b className="pr-cmt">[{p.comments}]</b>}
            </span>
            <span className="pr-meta">
              {p.author}{p.holder && <span className="vbadge ok">주주</span>}
              <span>· {p.ago}</span>
              {!compact && <span>· 조회 {num(p.views)}</span>}
              {p.likes > 0 && <span className="up">· 추천 {p.likes}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Body({ text }) {
  // 일반 텍스트로만 그린다. 줄바꿈만 살린다
  return <div className="post-body">{text.split('\n').map((l, i) => <p key={i}>{l || ' '}</p>)}</div>
}

export function PostView({ id, onBack, onStock }) {
  const a = useAuth()
  const [p, setP] = useState(null)
  const [err, setErr] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/posts/${id}`).then(async (r) => {
      const d = await r.json()
      if (!alive) return
      if (r.ok) setP(d); else setErr(d.detail ?? '글을 불러오지 못했어요')
    }).catch(() => alive && setErr('글을 불러오지 못했어요'))
    return () => { alive = false }
  }, [id])

  const guard = (fn) => async (...args) => {
    if (!a.user) { a.open('login'); return }
    try { setNote(null); await fn(...args) } catch (x) { setNote(x.message) }
  }
  const like = guard(async () => { const d = await send(`/api/posts/${id}/like`); setP((x) => ({ ...x, ...d })) })
  const comment = guard(async (e) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    try { const d = await send(`/api/posts/${id}/comments`, 'POST', { body: text }); setP((x) => ({ ...d, liked: x.liked })); setText('') } finally { setBusy(false) }
  })
  const remove = guard(async (kind, rid) => {
    if (!confirm('지울까요?')) return
    await send(kind === 'post' ? `/api/posts/${rid}` : `/api/comments/${rid}`, 'DELETE')
    if (kind === 'post') onBack()
    else setP((x) => ({ ...x, comment_list: x.comment_list.filter((c) => c.id !== rid) }))
  })
  const report = guard(async (target, rid) => {
    const reason = prompt('신고 이유를 적어 주세요 (예: 욕설, 홍보, 거짓 정보)', '부적절한 내용')
    if (reason == null) return
    const d = await send('/api/report', 'POST', { target, target_id: rid, reason })
    setNote(d.already ? '이미 신고했어요' : d.hidden ? '신고가 모여 가려졌어요' : '신고했어요. 운영자가 확인해요')
  })

  // 이 사람 글 안 보기: 글쓴이의 글·댓글·채팅이 내 화면에서 빠진다 (내 계정에서 다시 볼 수 있음)
  const block = guard(async (target, rid, author) => {
    if (!confirm(`${author} 님의 글·댓글·채팅을 내 화면에서 뺄까요? 상대에게는 알리지 않아요. 내 계정에서 다시 볼 수 있어요.`)) return
    await send('/api/me/blocks', 'POST', { target, target_id: rid })
    if (target === 'post') onBack()
    else { setP((x) => ({ ...x, comment_list: x.comment_list.filter((c) => c.author !== author) })); setNote(`${author} 님의 글을 숨겼어요`) }
  })

  if (err) return <div className="state">{err} <button className="btn link" onClick={onBack}>목록으로</button></div>
  if (!p) return <div className="state">불러오는 중…</div>
  return (
    <article className="post-view">
      <button className="btn link" onClick={onBack}>← 목록으로</button>
      <h2>
        {p.code && <button className="stock-chip" onClick={() => onStock?.(p.code)}>{p.name ?? p.code}</button>}
        {p.title}
      </h2>
      <p className="pr-meta">
        {p.author}{p.holder && <span className="vbadge ok">주주</span>}
        <span>· {p.ago}</span><span>· 조회 {num(p.views)}</span>
      </p>
      <Body text={p.body} />
      <div className="post-actions">
        <button className={`btn ${p.liked ? 'primary' : ''}`} onClick={like}>추천 {p.likes}</button>
        {p.can_delete && <button className="btn link sm" onClick={() => remove('post', p.id)}>지우기</button>}
        <button className="btn link sm muted-link" onClick={() => report('post', p.id)}>신고</button>
        {!p.can_delete && <button className="btn link sm muted-link" onClick={() => block('post', p.id, p.author)}>이 사람 글 안 보기</button>}
      </div>
      {note && <p className="note">{note}</p>}

      <h3>댓글 {p.comment_list.length}</h3>
      <ul className="cmt-rows">
        {p.comment_list.map((c) => (
          <li key={c.id}>
            <p className="pr-meta">
              <b>{c.author}</b>{c.is_author && <span className="vbadge">글쓴이</span>}{c.holder && <span className="vbadge ok">주주</span>}
              <span>· {c.ago}</span>
              {c.can_delete && <button className="btn link sm" onClick={() => remove('comment', c.id)}>지우기</button>}
              <button className="btn link sm muted-link" onClick={() => report('comment', c.id)}>신고</button>
              {!c.can_delete && <button className="btn link sm muted-link" onClick={() => block('comment', c.id, c.author)}>안 보기</button>}
            </p>
            <Body text={c.body} />
          </li>
        ))}
      </ul>
      <form className="cmt-form" onSubmit={comment}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500}
          placeholder={a.user ? '댓글을 남겨 주세요' : '로그인하면 댓글을 쓸 수 있어요'} onFocus={() => !a.user && a.open('login')} />
        <button className="btn primary" disabled={busy}>등록</button>
      </form>
    </article>
  )
}

/** 글쓰기 창. code가 있으면 그 종목 토론방에 쓴다 */
function WriteModal({ code = null, name = null, onClose, onDone }) {
  const [stock, setStock] = useState(code ? { code, name } : null)
  const [find, setFind] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const hits = useApi(!code && find.trim().length >= 1 ? `/api/board?q=${encodeURIComponent(find.trim())}&limit=6` : null).data?.rows ?? []

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      const d = await send('/api/posts', 'POST', { code: stock?.code ?? null, title, body })
      onDone(d.id)
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={stock ? `${stock.name ?? stock.code} 토론에 글쓰기` : '글쓰기'} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        {!code && (
          <label>종목 <small className="muted">선택 · 고르지 않으면 자유 게시판에 올라가요</small>
            {stock
              ? <span className="picked"><span className="stock-chip">{stock.name}</span><button type="button" className="btn link sm" onClick={() => setStock(null)}>빼기</button></span>
              : <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="종목 이름으로 찾기" />}
            {!stock && hits.length > 0 && (
              <span className="chips">
                {hits.map((h) => <button type="button" key={h.code} onClick={() => { setStock({ code: h.code, name: h.name }); setFind('') }}>{h.name}</button>)}
              </span>
            )}
          </label>
        )}
        <label>제목<input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={60} /></label>
        <label>내용<textarea value={body} onChange={(e) => setBody(e.target.value)} required minLength={2} maxLength={3000} rows={8} /></label>
        <p className="note">풍문·리딩방 홍보·시세를 움직이려는 글은 금지예요. 링크와 연락처는 쓸 수 없어요.</p>
        {err && <p className="form-err">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? '올리는 중…' : '올리기'}</button>
      </form>
    </Modal>
  )
}

/** 종목 화면 오른쪽 '토론' 탭 */
export function StockDiscuss({ code, name }) {
  const [open, setOpen] = useState(null)
  const [writing, setWriting] = useState(false)
  const [tick, setTick] = useState(0)
  if (open) return <div className="discuss"><PostView id={open} onBack={() => { setOpen(null); setTick((n) => n + 1) }} /></div>
  return (
    <div className="discuss">
      <div className="board-tools">
        <b>{name} 토론</b>
        <WriteButton onClick={() => setWriting(true)} />
      </div>
      <PostList path={`/api/posts?code=${code}`} tick={tick} onOpen={setOpen} compact empty="아직 이 종목 이야기가 없어요. 첫 글을 써 주세요" />
      {writing && <WriteModal code={code} name={name} onClose={() => setWriting(false)}
        onDone={(pid) => { setWriting(false); setTick((n) => n + 1); setOpen(pid) }} />}
    </div>
  )
}

/** 홈: 이번 주 인기글 */
export function HotPostsCard({ onOpen, onMore }) {
  return (
    <section className="card hot-posts">
      <h2>이번 주 인기글 <button className="btn link sm" onClick={onMore}>커뮤니티 가기 →</button></h2>
      <PostList path="/api/posts?sort=hot&limit=5" onOpen={onOpen} showStock compact empty="아직 인기글이 없어요. 커뮤니티에서 첫 글을 써 보세요" />
    </section>
  )
}
