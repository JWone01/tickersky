import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { num } from './lib.js'
import { LegalLinks } from './legal.jsx'

const AuthCtx = createContext(null)

const call = async (path, method = 'GET', body) => {
  const r = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) {
    const msg = typeof d.detail === 'string' ? d.detail
      : Array.isArray(d.detail) ? '입력 내용을 다시 확인해 주세요' : '잠시 후 다시 시도해 주세요'
    throw new Error(msg)
  }
  return d
}

export function AuthProvider({ children }) {
  const [me, setMe] = useState({ user: null, holdings: [], watch: [] })
  const [modal, setModal] = useState(null) // 'login' | 'account' | null

  const reload = useCallback(() => call('/api/me').then((d) => setMe({ user: d.user, holdings: d.holdings ?? [], watch: d.watch ?? [] })).catch(() => {}), [])
  useEffect(() => { reload() }, [reload])

  const value = {
    ...me,
    open: setModal,
    holdingOf: (code) => me.holdings.find((h) => h.code === code),
    login: async (mode, username, password, investType, nickname, agree, age14) => {
      const body = { username, password }
      if (mode === 'signup') { body.agree = Boolean(agree); body.age14 = Boolean(age14) }
      if (mode === 'signup' && investType) body.invest_type = investType
      if (mode === 'signup' && nickname) body.nickname = nickname
      await call(`/api/auth/${mode}`, 'POST', body)
      await reload()
    },
    setNickname: async (nickname) => {
      await call('/api/me/profile', 'PUT', { nickname })
      setMe((m) => ({ ...m, user: { ...m.user, nickname } }))
    },
    setInvestType: async (investType) => {
      await call('/api/me/profile', 'PUT', { invest_type: investType })
      setMe((m) => ({ ...m, user: { ...m.user, invest_type: investType } }))
    },
    logout: async () => { await call('/api/auth/logout', 'POST'); await reload() },
    saveHolding: async (code, qty, avg) => {
      const d = await call(`/api/me/holdings/${code}`, 'PUT', { qty: Number(qty), avg_price: Number(avg) })
      setMe((m) => ({ ...m, holdings: d.holdings }))
    },
    removeHolding: async (code) => {
      const d = await call(`/api/me/holdings/${code}`, 'DELETE')
      setMe((m) => ({ ...m, holdings: d.holdings }))
    },
    watchOf: (code) => me.watch.find((w) => w.code === code),
    // 관심종목 추가·알림 조건 바꾸기. 로그인 전이면 로그인 창을 연다
    setWatch: async (code, body = {}) => {
      if (!me.user) { setModal('login'); return false }
      const d = await call(`/api/me/watch/${code}`, 'PUT', { div_alert: true, ...body })
      setMe((m) => ({ ...m, watch: d.watch }))
      return true
    },
    unwatch: async (code) => {
      const d = await call(`/api/me/watch/${code}`, 'DELETE')
      setMe((m) => ({ ...m, watch: d.watch }))
    },
    linkKis: async (form) => {
      const d = await call('/api/me/broker/kis', 'POST', form)
      setMe((m) => ({ ...m, holdings: d.holdings }))
      return d.imported
    },
  }

  return (
    <AuthCtx.Provider value={value}>
      {children}
      {modal === 'login' && <LoginModal onClose={() => setModal(null)} />}
      {modal === 'account' && <AccountModal onClose={() => setModal(null)} />}
    </AuthCtx.Provider>
  )
}

export const useAuth = () => useContext(AuthCtx)

export const INVEST_TYPES = [
  ['안정형', '손실이 나는 게 가장 싫어요'],
  ['중립형', '적당히 오르내려도 괜찮아요'],
  ['공격형', '크게 흔들려도 수익을 노려요'],
]

/** 투자성향 고르기 (가입 창 · 내 계정 · 위험도 카드에서 같이 쓴다) */
export function InvestTypePicker({ value, onChange }) {
  return (
    <span className="seg invest-seg">
      {INVEST_TYPES.map(([t, hint]) => (
        <button type="button" key={t} title={hint} className={value === t ? 'on' : ''} onClick={() => onChange(t)}>{t}</button>
      ))}
    </span>
  )
}

/** 헤더 오른쪽 로그인 / 내 계정 버튼 */
export function AccountButton() {
  const a = useAuth()
  return a.user
    ? <button className="acct" onClick={() => a.open('account')}>{a.user.username} 님</button>
    : <button className="acct primary" onClick={() => a.open('login')}>로그인</button>
}

export function Modal({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className={`modal card ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="닫기">×</button></div>
        {children}
      </div>
    </div>
  )
}

function LoginModal({ onClose }) {
  const a = useAuth()
  const [mode, setMode] = useState('login')
  const [u, setU] = useState('')
  const [p, setP] = useState('')
  const [it, setIt] = useState(null)
  const [nick, setNick] = useState('')
  const [agree, setAgree] = useState(false)
  const [age14, setAge14] = useState(false)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    if (mode === 'signup' && !age14) { setErr('만 14세 이상만 가입할 수 있어요'); return }
    if (mode === 'signup' && !agree) { setErr('이용약관과 개인정보 처리방침에 동의해 주세요'); return }
    setBusy(true); setErr(null)
    try { await a.login(mode, u, p, it, nick.trim(), agree, age14); onClose() } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={mode === 'login' ? '로그인' : '회원가입'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>아이디<input value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" required minLength={3} maxLength={20} /></label>
        <label>비밀번호<input type="password" value={p} onChange={(e) => setP(e.target.value)}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8} /></label>
        {mode === 'signup' && (
          <label>닉네임 <small className="muted">선택 · 커뮤니티 글에 보이는 이름 (2~12자)</small>
            <input value={nick} onChange={(e) => setNick(e.target.value)} maxLength={12} placeholder="비우면 '개미-XXXX'로 보여요" />
          </label>
        )}
        {mode === 'signup' && (
          <div className="invest-field">
            <span>투자 성향 <small className="muted">선택 · 나중에 바꿀 수 있어요</small></span>
            <InvestTypePicker value={it} onChange={setIt} />
            {it && <small className="muted">{INVEST_TYPES.find(([t]) => t === it)[1]}</small>}
          </div>
        )}
        {mode === 'signup' && <p className="note">아이디는 채팅에 절대 나오지 않아요. 종목방마다 다른 익명 이름이 붙어요.</p>}
        {mode === 'signup' && (
          <div className="agree">
            <label className="agree-check"><input type="checkbox" checked={age14} onChange={(e) => setAge14(e.target.checked)} />
              <span><b>(필수)</b> 만 14세 이상이에요</span></label>
            <label className="agree-check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span><b>(필수)</b> 이용약관과 개인정보 처리방침에 동의해요</span></label>
            <small className="muted"><LegalLinks prefix="내용 보기: " /></small>
          </div>
        )}
        {err && <p className="form-err">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? '잠시만요…' : mode === 'login' ? '로그인' : '가입하기'}</button>
        <button type="button" className="btn link" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setErr(null) }}>
          {mode === 'login' ? '처음이세요? 회원가입' : '이미 계정이 있어요'}
        </button>
      </form>
    </Modal>
  )
}

function AccountModal({ onClose }) {
  const a = useAuth()
  const [kis, setKis] = useState({ app_key: '', app_secret: '', account: '' })
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const link = async (e) => {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const n = await a.linkKis(kis)
      setMsg({ ok: true, text: `보유 종목 ${n}개를 불러왔어요` })
      setKis({ app_key: '', app_secret: '', account: '' })
    } catch (x) { setMsg({ ok: false, text: x.message }) } finally { setBusy(false) }
  }
  return (
    <Modal title="내 계정" onClose={onClose}>
      <NicknameField />

      <h3>내 투자 성향</h3>
      <InvestTypePicker value={a.user?.invest_type} onChange={(t) => a.setInvestType(t).catch((x) => setMsg({ ok: false, text: x.message }))} />
      <p className="note">홈의 '내 주식 위험도'에서 내 성향에 비해 위험한지 알려 드려요.</p>

      <h3>내 보유 종목</h3>
      {a.holdings.length ? (
        <table className="tbl">
          <thead><tr><th>종목</th><th>수량</th><th>평균 단가</th><th>확인</th><th /></tr></thead>
          <tbody>
            {a.holdings.map((h) => (
              <tr key={h.code}>
                <td>{h.code}</td><td>{num(h.qty)}주</td><td>{num(h.avg_price)}원</td>
                <td><SourceBadge source={h.source} /></td>
                <td><button className="btn link sm" onClick={() => a.removeHolding(h.code)}>삭제</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="note">아직 없어요. 종목 화면의 채팅 아래에서 등록하거나 증권사를 연결하세요.</p>}

      <h3>증권사 연결 <small className="muted">한국투자증권</small></h3>
      <p className="note">
        한국투자증권 Open API에서 발급한 앱키로 잔고를 한 번 불러와요. 불러온 종목은 채팅에 <b>증권사 확인</b> 표시가 붙어요.
        앱키·시크릿·계좌번호는 서버에 저장하지 않고 바로 버려요.
      </p>
      <form className="form" onSubmit={link}>
        <label>앱키<input value={kis.app_key} onChange={(e) => setKis({ ...kis, app_key: e.target.value })} required autoComplete="off" /></label>
        <label>앱시크릿<input type="password" value={kis.app_secret} onChange={(e) => setKis({ ...kis, app_secret: e.target.value })} required autoComplete="off" /></label>
        <label>계좌번호<input placeholder="12345678-01" value={kis.account} onChange={(e) => setKis({ ...kis, account: e.target.value })} required autoComplete="off" /></label>
        {msg && <p className={msg.ok ? 'note' : 'form-err'}>{msg.text}</p>}
        <button className="btn" disabled={busy}>{busy ? '불러오는 중…' : '잔고 불러오기'}</button>
      </form>

      <BlockList />

      {a.user?.is_admin && <AdminSection />}

      <button className="btn link" onClick={async () => { await a.logout(); onClose() }}>로그아웃</button>
      {!a.user?.is_admin && <Withdraw onDone={onClose} />}
      <p className="note"><LegalLinks /></p>
    </Modal>
  )
}

function NicknameField() {
  const a = useAuth()
  const [v, setV] = useState(a.user?.nickname ?? '')
  const [msg, setMsg] = useState(null)
  const save = async (e) => {
    e.preventDefault()
    try { await a.setNickname(v.trim()); setMsg({ ok: true, text: '바꿨어요' }) } catch (x) { setMsg({ ok: false, text: x.message }) }
  }
  return (
    <>
      <h3>닉네임 <small className="muted">커뮤니티 글에 보이는 이름</small></h3>
      <form className="nick-form" onSubmit={save}>
        <input value={v} onChange={(e) => setV(e.target.value)} minLength={2} maxLength={12} required placeholder="2~12자" />
        <button className="btn">저장</button>
      </form>
      {msg && <p className={msg.ok ? 'note' : 'form-err'}>{msg.text}</p>}
    </>
  )
}

export function SourceBadge({ source }) {
  if (source === 'demo') return <span className="vbadge">예시</span>
  return source === 'kis'
    ? <span className="vbadge ok">증권사 확인</span>
    : <span className="vbadge">직접 입력</span>
}

/** 관리자: 데모 대화 켜기·끄기와 속도 */
function AdminSection() {
  const [demo, setDemo] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => { call('/api/admin/demo').then(setDemo).catch((x) => setErr(x.message)) }, [])
  const save = async (next) => {
    try { setDemo(await call('/api/admin/demo', 'POST', next)) } catch (x) { setErr(x.message) }
  }
  return (
    <>
      <h3>관리자 <small className="muted">채팅 글 옆 '숨기기'로 글을 내릴 수 있어요</small></h3>
      {err && <p className="form-err">{err}</p>}
      {demo && (
        <div className="admin-row">
          <span>데모 대화</span>
          <span className="seg">
            {[[false, '끄기'], [true, '켜기']].map(([v, l]) => (
              <button key={l} className={demo.on === v ? 'on' : ''} onClick={() => save({ ...demo, on: v })}>{l}</button>
            ))}
          </span>
          <span className="seg">
            {[['slow', '느리게'], ['normal', '보통'], ['fast', '빠르게']].map(([v, l]) => (
              <button key={v} className={demo.speed === v ? 'on' : ''} onClick={() => save({ ...demo, speed: v })}>{l}</button>
            ))}
          </span>
        </div>
      )}
      <p className="note">데모 대화는 보고 있는 종목방에만 자동 글을 올리고, 화면에 '데모 대화' 표시가 붙어요.</p>
      <ReportList />
    </>
  )
}


/** 관리자: 신고가 들어온 글 목록. 가리기·되살리기 */
function ReportList() {
  const [items, setItems] = useState(null)
  const load = useCallback(() => call('/api/admin/reports').then((d) => setItems(d.items)).catch(() => setItems([])), [])
  useEffect(() => { load() }, [load])
  const KIND = { post: '글', comment: '댓글', chat: '채팅' }
  const set = async (x, hidden) => { await call(`/api/admin/${x.target}/${x.target_id}`, 'POST', { hidden }); load() }
  return (
    <>
      <h3>신고 목록 <small className="muted">3명이 신고하면 자동으로 가려져요</small></h3>
      {!items?.length ? <p className="note">{items ? '들어온 신고가 없어요' : '불러오는 중…'}</p> : (
        <table className="tbl compact">
          <thead><tr><th>종류</th><th>내용</th><th>신고</th><th /></tr></thead>
          <tbody>
            {items.map((x) => (
              <tr key={`${x.target}${x.target_id}`}>
                <td>{KIND[x.target]}</td>
                <td className="report-text" title={x.reason}>{x.text}</td>
                <td>{x.count}명</td>
                <td><button className="btn link sm" onClick={() => set(x, !x.hidden)}>{x.hidden ? '되살리기' : '가리기'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

/** 내 계정: '이 사람 글 안 보기'로 숨긴 회원 목록과 풀기 */
function BlockList() {
  const [items, setItems] = useState(null)
  useEffect(() => { call('/api/me/blocks').then((d) => setItems(d.items)).catch(() => setItems([])) }, [])
  const undo = async (id) => { const d = await call(`/api/me/blocks/${id}`, 'DELETE'); setItems(d.items) }
  return (
    <>
      <h3>안 보기로 한 회원 <small className="muted">글·댓글·채팅이 내 화면에서만 빠져요</small></h3>
      {!items?.length ? <p className="note">{items ? '없어요. 글이나 채팅의 "안 보기"를 누르면 여기에 모여요.' : '불러오는 중…'}</p> : (
        <ul className="block-list">
          {items.map((b) => (
            <li key={b.id}><span>{b.label}</span><small className="muted">{b.date}</small>
              <button className="btn link sm" onClick={() => undo(b.id)}>다시 보기</button></li>
          ))}
        </ul>
      )}
    </>
  )
}

/** 회원 탈퇴: 비밀번호를 다시 확인하고 계정과 기록을 모두 지운다 */
function Withdraw({ onDone }) {
  const a = useAuth()
  const [open, setOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [err, setErr] = useState(null)
  const go = async (e) => {
    e.preventDefault()
    if (!confirm('정말 탈퇴할까요? 보유 종목·관심종목·글·댓글·채팅이 모두 지워지고 되돌릴 수 없어요.')) return
    try { await call('/api/me/withdraw', 'POST', { password: pw }); await a.logout().catch(() => {}); onDone() } catch (x) { setErr(x.message) }
  }
  if (!open) return <button className="btn link sm muted-link" onClick={() => setOpen(true)}>회원 탈퇴</button>
  return (
    <form className="form withdraw" onSubmit={go}>
      <h3>회원 탈퇴</h3>
      <p className="note">계정과 보유 종목·관심종목·글·댓글·추천·신고·채팅·안 보기 목록을 바로 모두 지워요. 되돌릴 수 없어요.</p>
      <label>비밀번호 확인<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="current-password" /></label>
      {err && <p className="form-err">{err}</p>}
      <button className="btn danger">탈퇴하기</button>
      <button type="button" className="btn link" onClick={() => setOpen(false)}>취소</button>
    </form>
  )
}
