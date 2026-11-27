"""회원, 보유 종목, 주주 익명 채팅, 실시간 시세 방송.

- 비밀번호는 scrypt로 해시해서 저장한다. 로그인은 httpOnly 쿠키 세션(토큰은 sha256으로만 저장).
- 채팅 화면에는 아이디를 절대 내보내지 않는다. 종목마다 다른 익명 이름(HMAC)을 쓰므로
  두 종목방의 글을 이어 붙여 한 사람의 포트폴리오를 알아내기 어렵다.
- 글은 그 종목을 보유(수량 > 0)한 회원만 쓸 수 있다. 읽기는 누구나. 관리자는 보유 없이 '운영자'로 쓰고, 글을 숨길 수 있다.
- 데모 대화(demo_chat.py)가 켜져 있으면 봇 회원의 글이 demo=1로 섞인다. 화면에 '데모 대화' 표시가 붙는다.
"""
import asyncio
import hashlib
import hmac
import os
import re
import secrets
import time
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Cookie, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import (BigInteger, Column, Float, ForeignKey, Integer, MetaData, String, Table, Text,
                        UniqueConstraint, delete, func, insert, inspect, select, text, update)

from . import realtime
from .db import ROOT
from .db import engine as db

router = APIRouter()
meta = MetaData()

users = Table(
    "users", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("username", String(32), unique=True, nullable=False),
    Column("pw_hash", String(200), nullable=False),
    Column("created", BigInteger, nullable=False),
    Column("is_admin", Integer, nullable=False, default=0),
    Column("is_bot", Integer, nullable=False, default=0),  # 데모 대화용 봇. 로그인 불가
    Column("invest_type", String(3)),  # 안정형 · 중립형 · 공격형. '내 주식 위험도'에 쓴다
    Column("nickname", String(12)),  # 게시판에 보이는 이름. 없으면 '개미-XXXX'
    Column("agreed_at", BigInteger),  # 이용약관·개인정보 처리방침에 동의한 시각 (가입 때 필수)
)
sessions = Table(
    "sessions", meta,
    Column("token_hash", String(64), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("expires", BigInteger, nullable=False),
)
holdings = Table(
    "holdings", meta,
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("code", String(12), nullable=False),
    Column("qty", Integer, nullable=False),
    Column("avg_price", Float, nullable=False),
    Column("source", String(16), nullable=False),  # manual · kis
    Column("updated", BigInteger, nullable=False),
    UniqueConstraint("user_id", "code"),
)
messages = Table(
    "chat_messages", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("code", String(12), nullable=False, index=True),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),  # 관리용. 화면에는 내보내지 않음
    Column("anon", String(16), nullable=False),
    Column("qty", Integer, nullable=False),
    Column("ret_pct", Float),
    Column("verified", Integer, nullable=False),
    Column("text", Text, nullable=False),
    Column("created", BigInteger, nullable=False),
    Column("demo", Integer, nullable=False, default=0),
    Column("admin", Integer, nullable=False, default=0),
    Column("hidden", Integer, nullable=False, default=0),
)
# 관심종목과 알림 조건. 알림은 화면이 열려 있을 때 브라우저가 확인한다(한 번 울리면 그 조건은 꺼진다)
watchlist = Table(
    "watchlist", meta,
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("code", String(12), nullable=False),
    Column("above", Float),  # 이 가격 이상이 되면 알림
    Column("below", Float),  # 이 가격 이하가 되면 알림
    Column("div_alert", Integer, nullable=False, default=1),  # 배당기준일 3일 전 알림
    Column("created", BigInteger, nullable=False),
    UniqueConstraint("user_id", "code"),
)
# '이 사람 글 안 보기': 차단한 회원의 게시판 글·댓글·채팅을 내 화면에서만 뺀다 (상대에게 알리지 않음)
user_blocks = Table(
    "user_blocks", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("blocked_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("label", String(40), nullable=False),  # 차단 목록에 보일 이름 (닉네임 또는 '채팅 익명 이름 · 종목')
    Column("created", BigInteger, nullable=False),
    UniqueConstraint("user_id", "blocked_id"),
)
meta.create_all(db)


def _migrate():
    """예전에 만든 테이블에 새 칸이 없으면 붙인다."""
    insp = inspect(db)
    for table in (users, messages):
        have = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name not in have:
                kind = (f"VARCHAR({col.type.length})" if isinstance(col.type, String)
                        else "INTEGER NOT NULL DEFAULT 0")
                with db.begin() as c:
                    c.execute(text(f"ALTER TABLE {table.name} ADD COLUMN {col.name} {kind}"))


_migrate()

SESSION_DAYS = 30
COOKIE = "ks_session"


def _secret():
    path = ROOT / "data" / ".chat_secret"
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        path.write_text(secrets.token_hex(32))
    return path.read_text().strip().encode()


SECRET = _secret()


# ---------------------------------------------------------------- 비밀번호 · 세션

def _hash_pw(pw, salt=None):
    salt = salt or secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1)
    return f"scrypt${salt.hex()}${h.hex()}"


def _check_pw(pw, stored):
    if not stored.startswith("scrypt$"):  # 봇 등 로그인 불가 계정
        return False
    _, salt, h = stored.split("$")
    return hmac.compare_digest(_hash_pw(pw, bytes.fromhex(salt)).split("$")[2], h)


def _new_session(user_id):
    token = secrets.token_urlsafe(32)
    with db.begin() as c:
        c.execute(insert(sessions).values(token_hash=hashlib.sha256(token.encode()).hexdigest(),
                                          user_id=user_id, expires=int(time.time()) + SESSION_DAYS * 86400))
    return token


def user_from_token(token):
    if not token:
        return None
    with db.connect() as c:
        row = c.execute(
            select(users.c.id, users.c.username, users.c.is_admin, users.c.invest_type, users.c.nickname)
            .join(sessions, sessions.c.user_id == users.c.id)
            .where(sessions.c.token_hash == hashlib.sha256(token.encode()).hexdigest(),
                   sessions.c.expires > int(time.time()))).first()
    return ({"id": row.id, "username": row.username, "is_admin": bool(row.is_admin),
             "invest_type": row.invest_type, "nickname": row.nickname} if row else None)


def _require(token):
    u = user_from_token(token)
    if not u:
        raise HTTPException(401, "로그인이 필요해요")
    return u


def _require_admin(token):
    u = _require(token)
    if not u["is_admin"]:
        raise HTTPException(403, "관리자만 할 수 있어요")
    return u


# 배포(HTTPS)에서는 COOKIE_SECURE=1로 켜서 로그인 쿠키가 암호화된 연결로만 오가게 한다
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "0") not in ("0", "", "false")


def _set_cookie(resp, token):
    resp.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=COOKIE_SECURE)


def anon_name(user_id, code):
    """종목마다 다른 익명 이름. 같은 사람이라도 다른 종목방에서는 이름이 다르다."""
    return hmac.new(SECRET, f"{user_id}:{code}".encode(), hashlib.sha256).hexdigest()[:6].upper()


# ---------------------------------------------------------------- 회원 API

class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=20, pattern=r"^[A-Za-z0-9_가-힣]+$")
    password: str = Field(min_length=8, max_length=100)


InvestType = Literal["안정형", "중립형", "공격형"]


NICK = r"^[A-Za-z0-9_가-힣]{2,12}$"


class Signup(Credentials):
    invest_type: InvestType | None = None
    nickname: str | None = Field(None, pattern=NICK)
    agree: bool = False  # 이용약관·개인정보 처리방침 동의 (필수)
    age14: bool = False  # 만 14세 이상 확인 (필수, 14세 미만은 법정대리인 동의가 필요해 받지 않음)


def _nick_taken(c, nickname, me=None):
    q = select(users.c.id).where(func.lower(users.c.nickname) == nickname.lower())
    if me:
        q = q.where(users.c.id != me)
    return c.execute(q).first() is not None


# ---------------------------------------------------------------- 접속지(IP) 기준 제한
# 아이디 기준 잠금만으로는 여러 아이디를 돌려 가며 비밀번호를 맞혀 보는 것을 막지 못한다.
# 한 주소에서 10분 안에 로그인 실패 20번(회사·학교처럼 여러 명이 한 주소를 쓸 수 있어 넉넉하게),
# 1시간 안에 가입 5번을 넘으면 잠시 막는다. 메모리에만 보관한다.
# 서버 앞에 프록시(Render·nginx)가 있으면 TRUST_PROXY=1로 X-Forwarded-For의 첫 주소를 쓴다.
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") not in ("0", "", "false")
IP_MAX_FAILS, IP_LOCK_SEC = 20, 600
SIGNUP_PER_IP, SIGNUP_WINDOW = 5, 3600
_ip_fails: dict[str, list[float]] = {}
_ip_signups: dict[str, list[float]] = {}


def client_ip(request):
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "?"


def _recent(store, key, window, now):
    lst = [t for t in store.get(key, []) if now - t < window]
    store[key] = lst
    return lst


@router.post("/api/auth/signup")
def signup(body: Signup, resp: Response, request: Request):
    if not body.agree:
        raise HTTPException(400, "이용약관과 개인정보 처리방침에 동의해 주세요")
    if not body.age14:
        raise HTTPException(400, "만 14세 이상만 가입할 수 있어요")
    ip, now = client_ip(request), time.time()
    if len(_recent(_ip_signups, ip, SIGNUP_WINDOW, now)) >= SIGNUP_PER_IP:
        raise HTTPException(429, "짧은 시간에 가입이 너무 많았어요. 잠시 뒤에 다시 시도해 주세요")
    with db.begin() as c:
        if c.execute(select(users.c.id).where(users.c.username == body.username)).first():
            raise HTTPException(409, "이미 있는 아이디예요")
        if body.nickname and _nick_taken(c, body.nickname):
            raise HTTPException(409, "이미 쓰는 닉네임이에요")
        uid = c.execute(insert(users).values(username=body.username, pw_hash=_hash_pw(body.password),
                                             created=int(time.time()), invest_type=body.invest_type,
                                             nickname=body.nickname, agreed_at=int(time.time()))).inserted_primary_key[0]
    _ip_signups[ip].append(now)
    _set_cookie(resp, _new_session(uid))
    return {"username": body.username}


# 같은 아이디로 10분 안에 5번 틀리면 10분 동안 로그인을 막는다 (메모리에만 보관, 서버를 다시 켜면 풀림)
MAX_FAILS, LOCK_SEC = 5, 600
_fails: dict[str, list[float]] = {}


@router.post("/api/auth/login")
def login(body: Credentials, resp: Response, request: Request):
    key = body.username.lower()
    now = time.time()
    ip = client_ip(request)
    if len(_recent(_ip_fails, ip, IP_LOCK_SEC, now)) >= IP_MAX_FAILS:
        raise HTTPException(429, "이 접속지에서 로그인 실패가 너무 많았어요. 10분 뒤에 다시 시도해 주세요")
    recent = [t for t in _fails.get(key, []) if now - t < LOCK_SEC]
    if len(recent) >= MAX_FAILS:
        wait = int((LOCK_SEC - (now - recent[0])) // 60) + 1
        raise HTTPException(429, f"비밀번호를 여러 번 틀렸어요. {wait}분 뒤에 다시 시도해 주세요")
    with db.connect() as c:
        row = c.execute(select(users).where(users.c.username == body.username)).first()
    if not row or not _check_pw(body.password, row.pw_hash):
        _fails[key] = recent + [now]
        _ip_fails[ip].append(now)
        raise HTTPException(401, "아이디나 비밀번호가 맞지 않아요")
    _fails.pop(key, None)
    _set_cookie(resp, _new_session(row.id))
    return {"username": row.username}


@router.post("/api/auth/logout")
def logout(resp: Response, ks_session: str | None = Cookie(None)):
    if ks_session:
        with db.begin() as c:
            c.execute(delete(sessions).where(
                sessions.c.token_hash == hashlib.sha256(ks_session.encode()).hexdigest()))
    resp.delete_cookie(COOKIE)
    return {"ok": True}


def _holdings_of(user_id):
    with db.connect() as c:
        rows = c.execute(select(holdings).where(holdings.c.user_id == user_id)).all()
    return {r.code: {"code": r.code, "qty": r.qty, "avg_price": r.avg_price, "source": r.source} for r in rows}


@router.get("/api/me")
def me(ks_session: str | None = Cookie(None)):
    u = user_from_token(ks_session)
    if not u:
        return {"user": None}
    return {"user": {"username": u["username"], "is_admin": u["is_admin"], "invest_type": u["invest_type"],
                     "nickname": u["nickname"]},
            "holdings": list(_holdings_of(u["id"]).values()), "watch": _watch_of(u["id"])}


class Profile(BaseModel):
    invest_type: InvestType | None = None
    nickname: str | None = Field(None, pattern=NICK)


@router.put("/api/me/profile")
def set_profile(body: Profile, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    vals = body.model_dump(exclude_none=True)
    with db.begin() as c:
        if body.nickname and _nick_taken(c, body.nickname, u["id"]):
            raise HTTPException(409, "이미 쓰는 닉네임이에요")
        if vals:
            c.execute(update(users).where(users.c.id == u["id"]).values(**vals))
    return vals


def holders_count(code):
    """이 종목을 보유 등록한 회원 수 (봇 제외)."""
    with db.connect() as c:
        return c.execute(select(func.count()).select_from(holdings.join(users, holdings.c.user_id == users.c.id))
                         .where(holdings.c.code == code, holdings.c.qty > 0, users.c.is_bot == 0)).scalar()


@router.get("/api/holders/{code}")
def holders(code: str):
    return {"code": code, "holders": holders_count(code)}


# ---------------------------------------------------------------- 관심종목 · 알림

MAX_WATCH = 50


def _watch_of(user_id):
    with db.connect() as c:
        rows = c.execute(select(watchlist).where(watchlist.c.user_id == user_id)
                         .order_by(watchlist.c.created)).all()
    return [{"code": r.code, "above": r.above, "below": r.below, "div_alert": bool(r.div_alert)} for r in rows]


class Watch(BaseModel):
    above: float | None = Field(None, gt=0, le=10 ** 9)
    below: float | None = Field(None, gt=0, le=10 ** 9)
    div_alert: bool = True


@router.put("/api/me/watch/{code}")
def set_watch(code: str, body: Watch, ks_session: str | None = Cookie(None)):
    """관심종목 추가 또는 알림 조건 바꾸기."""
    u = _require(ks_session)
    if not re.fullmatch(r"[0-9A-Z]{6}", code):
        raise HTTPException(400, "종목 코드가 올바르지 않아요")
    with db.begin() as c:
        old = c.execute(select(watchlist.c.created).where(watchlist.c.user_id == u["id"], watchlist.c.code == code)).first()
        if not old and len(_watch_of(u["id"])) >= MAX_WATCH:
            raise HTTPException(400, f"관심종목은 {MAX_WATCH}개까지 담을 수 있어요")
        c.execute(delete(watchlist).where(watchlist.c.user_id == u["id"], watchlist.c.code == code))
        c.execute(insert(watchlist).values(user_id=u["id"], code=code, above=body.above, below=body.below,
                                           div_alert=int(body.div_alert),
                                           created=old.created if old else int(time.time() * 1000)))
    return {"watch": _watch_of(u["id"])}


@router.delete("/api/me/watch/{code}")
def remove_watch(code: str, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    with db.begin() as c:
        c.execute(delete(watchlist).where(watchlist.c.user_id == u["id"], watchlist.c.code == code))
    return {"watch": _watch_of(u["id"])}


class Holding(BaseModel):
    qty: int = Field(ge=0, le=10 ** 9)
    avg_price: float = Field(gt=0, le=10 ** 9)


def _upsert_holding(c, user_id, code, qty, avg_price, source):
    c.execute(delete(holdings).where(holdings.c.user_id == user_id, holdings.c.code == code))
    if qty > 0:
        c.execute(insert(holdings).values(user_id=user_id, code=code, qty=qty, avg_price=avg_price,
                                          source=source, updated=int(time.time())))


@router.put("/api/me/holdings/{code}")
def set_holding(code: str, body: Holding, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    if not re.fullmatch(r"\d{6}", code):
        raise HTTPException(400, "종목 코드가 올바르지 않아요")
    with db.begin() as c:
        _upsert_holding(c, u["id"], code, body.qty, body.avg_price, "manual")
    return {"holdings": list(_holdings_of(u["id"]).values())}


@router.delete("/api/me/holdings/{code}")
def remove_holding(code: str, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    with db.begin() as c:
        c.execute(delete(holdings).where(holdings.c.user_id == u["id"], holdings.c.code == code))
    return {"holdings": list(_holdings_of(u["id"]).values())}


class KisLink(BaseModel):
    app_key: str = Field(min_length=10, max_length=100)
    app_secret: str = Field(min_length=10, max_length=300)
    account: str = Field(pattern=r"^\d{8}-?\d{2}$")


@router.post("/api/me/broker/kis")
def link_kis(body: KisLink, ks_session: str | None = Cookie(None)):
    """한국투자증권 잔고를 불러와 '증권사 인증' 보유로 저장한다. 앱키·시크릿·계좌번호는 저장하지 않는다."""
    u = _require(ks_session)
    account = body.account if "-" in body.account else f"{body.account[:8]}-{body.account[8:]}"
    try:
        rows = realtime.KIS(body.app_key, body.app_secret).holdings(account)
    except Exception as e:
        raise HTTPException(502, f"증권사에서 잔고를 불러오지 못했어요 ({str(e)[:80]})")
    with db.begin() as c:
        c.execute(delete(holdings).where(holdings.c.user_id == u["id"], holdings.c.source == "kis"))
        for h in rows:
            _upsert_holding(c, u["id"], h["code"], h["qty"], h["avg_price"] or 1, "kis")
    return {"imported": len(rows), "holdings": list(_holdings_of(u["id"]).values())}


# ---------------------------------------------------------------- 채팅

MAX_LEN = 200
MIN_GAP = 3.0  # 초. 도배 방지
# 리딩방 홍보·연락처 유도를 막는다
BLOCK = re.compile(r"(https?://|www\.|open\.kakao|t\.me/|카톡|오픈채팅|텔레그램|리딩방|01[016789][-\s.]?\d{3,4}[-\s.]?\d{4})", re.I)


def _public(row):
    return {"id": row.id, "anon": row.anon, "qty": row.qty, "ret_pct": row.ret_pct,
            "verified": bool(row.verified), "text": row.text, "demo": bool(row.demo), "admin": bool(row.admin),
            "time": datetime.fromtimestamp(row.created).strftime("%H:%M")}


# ---------------------------------------------------------------- 이 사람 글 안 보기 (차단)

_blocks: dict[int, set[int]] = {}  # 회원 → 차단한 회원들 (메모리 캐시, 쓸 때마다 갱신)


def blocked_ids(user_id):
    if not user_id:
        return set()
    if user_id not in _blocks:
        with db.connect() as c:
            _blocks[user_id] = {r[0] for r in c.execute(select(user_blocks.c.blocked_id)
                                                        .where(user_blocks.c.user_id == user_id))}
    return _blocks[user_id]


def add_block(user_id, blocked_id, label):
    with db.begin() as c:
        if not c.execute(select(user_blocks.c.id).where(user_blocks.c.user_id == user_id,
                                                        user_blocks.c.blocked_id == blocked_id)).first():
            c.execute(insert(user_blocks).values(user_id=user_id, blocked_id=blocked_id, label=label[:40],
                                                 created=int(time.time())))
    _blocks.pop(user_id, None)


def remove_block(user_id, block_id):
    with db.begin() as c:
        c.execute(delete(user_blocks).where(user_blocks.c.id == block_id, user_blocks.c.user_id == user_id))
    _blocks.pop(user_id, None)


def forget_user(user_id):
    """회원 탈퇴 때 캐시에서도 지운다."""
    _blocks.pop(user_id, None)
    for s in _blocks.values():
        s.discard(user_id)


@router.get("/api/chat/{code}")
def chat_history(code: str, limit: int = 50, ks_session: str | None = Cookie(None)):
    me = user_from_token(ks_session)
    q = select(messages).where(messages.c.code == code, messages.c.hidden == 0)
    hide = blocked_ids(me["id"]) if me else set()
    if hide:
        q = q.where(messages.c.user_id.not_in(hide))
    with db.connect() as c:
        rows = c.execute(q.order_by(messages.c.id.desc()).limit(min(limit, 200))).all()
    return {"messages": [_public(r) for r in reversed(rows)]}


class Hub:
    """종목방별 웹소켓 연결과 1초 시세 방송."""

    def __init__(self, interval=1.0):
        self.rooms: dict[str, set[WebSocket]] = {}
        self.user_of: dict[WebSocket, int] = {}  # 연결 → 로그인한 회원 (차단한 사람의 채팅을 빼고 보내려고)
        self.last: dict[str, dict] = {}
        self.last_post: dict[int, float] = {}
        self.interval = interval
        self.task = None
        self.demo_task = None
        on = os.environ.get("DEMO_CHAT", "0") not in ("0", "", "false")
        self.demo = {"on": on, "speed": os.environ.get("DEMO_CHAT_SPEED", "normal")}

    def ensure_running(self):
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self._loop())
        if self.demo_task is None or self.demo_task.done():
            from . import demo_chat
            self.demo_task = asyncio.create_task(demo_chat.run(self))

    async def _loop(self):
        while True:
            codes = [c for c, s in self.rooms.items() if s]
            if codes:
                try:
                    qs = await asyncio.to_thread(realtime.quotes, codes)
                except Exception:
                    qs = {}
                now = datetime.now().strftime("%H:%M:%S")
                for code, q in qs.items():
                    self.last[code] = q
                    await self.broadcast(code, {"type": "quote", "ts": now, **q})
            await asyncio.sleep(self.interval)

    async def broadcast(self, code, msg):
        dead = []
        for ws in list(self.rooms.get(code, ())):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.rooms[code].discard(ws)

    async def broadcast_chat(self, code, msg, author_id):
        """채팅 한 줄을 보내되, 글쓴이를 차단한 사람에게는 보내지 않는다."""
        dead = []
        for ws in list(self.rooms.get(code, ())):
            if author_id in blocked_ids(self.user_of.get(ws)):
                continue
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.rooms[code].discard(ws)

    def viewers(self, code):
        return len(self.rooms.get(code, ()))


hub = Hub(float(os.environ.get("REALTIME_INTERVAL", "1")))


def _post(user, code, text):
    """채팅 한 줄 저장. 오류면 사용자에게 보여줄 문장을 돌려준다."""
    text = " ".join(text.split())
    if not text:
        return None, "내용을 입력해 주세요"
    if len(text) > MAX_LEN:
        return None, f"{MAX_LEN}자까지 쓸 수 있어요"
    if BLOCK.search(text):
        return None, "링크·연락처·외부 채팅방 안내는 쓸 수 없어요"
    if time.time() - hub.last_post.get(user["id"], 0) < MIN_GAP:
        return None, "조금 천천히 보내 주세요"
    h = _holdings_of(user["id"]).get(code)
    if user["is_admin"] and not h:
        return _save(code, user["id"], "운영자", 0, None, False, text, admin=True), None
    if not h:
        return None, "이 종목을 보유한 분만 글을 쓸 수 있어요"
    price = (hub.last.get(code) or {}).get("price")
    if not price:
        try:
            price = realtime.quotes([code])[code]["price"]
        except Exception:
            price = None
    ret = round((price / h["avg_price"] - 1) * 100, 2) if price and h["avg_price"] else None
    msg = _save(code, user["id"], anon_name(user["id"], code), h["qty"], ret, h["source"] == "kis", text)
    return msg, None


def _save(code, user_id, anon, qty, ret, verified, text, demo=False, admin=False):
    with db.begin() as c:
        mid = c.execute(insert(messages).values(
            code=code, user_id=user_id, anon=anon, qty=qty, ret_pct=ret, verified=int(verified), text=text,
            created=int(time.time()), demo=int(demo), admin=int(admin))).inserted_primary_key[0]
        row = c.execute(select(messages).where(messages.c.id == mid)).first()
    if not demo:
        hub.last_post[user_id] = time.time()
    return _public(row)


@router.websocket("/api/ws/stock/{code}")
async def stock_socket(ws: WebSocket, code: str):
    if not re.fullmatch(r"\d{6}", code):
        await ws.close(code=1008)
        return
    await ws.accept()
    user = await asyncio.to_thread(user_from_token, ws.cookies.get(COOKIE))
    room = hub.rooms.setdefault(code, set())
    room.add(ws)
    if user:
        hub.user_of[ws] = user["id"]
    hub.ensure_running()
    hello = {"type": "hello", "viewers": hub.viewers(code), "source": realtime.source_name(),
             "me": anon_name(user["id"], code) if user else None, "demo": hub.demo["on"]}
    if code in hub.last:
        hello["quote"] = hub.last[code]
    try:
        # 첫 인사도 안쪽에서: 들어오자마자 창을 닫으면 보내는 중에 끊겨 오류가 났다
        await ws.send_json(hello)
        await hub.broadcast(code, {"type": "viewers", "viewers": hub.viewers(code)})
        while True:
            data = await ws.receive_json()
            if data.get("type") != "chat":
                continue
            if not user:
                await ws.send_json({"type": "error", "text": "로그인하면 채팅할 수 있어요"})
                continue
            msg, err = await asyncio.to_thread(_post, user, code, str(data.get("text", "")))
            if err:
                await ws.send_json({"type": "error", "text": err})
            else:
                await hub.broadcast_chat(code, {"type": "chat", **msg}, user["id"])
    except (WebSocketDisconnect, RuntimeError, ValueError, OSError):  # OSError: 보내는 중에 끊김(ClientDisconnected)
        pass
    finally:
        room.discard(ws)
        hub.user_of.pop(ws, None)
        await hub.broadcast(code, {"type": "viewers", "viewers": hub.viewers(code)})


# ---------------------------------------------------------------- 관리자

@router.delete("/api/admin/chat/{mid}")
async def hide_message(mid: int, ks_session: str | None = Cookie(None)):
    _require_admin(ks_session)
    with db.begin() as c:
        row = c.execute(select(messages.c.code).where(messages.c.id == mid)).first()
        if not row:
            raise HTTPException(404, "글이 없어요")
        c.execute(update(messages).where(messages.c.id == mid).values(hidden=1))
    await hub.broadcast(row.code, {"type": "hide", "id": mid})
    return {"ok": True}


class DemoSetting(BaseModel):
    on: bool
    speed: str = Field("normal", pattern="^(slow|normal|fast)$")


@router.get("/api/admin/demo")
def get_demo(ks_session: str | None = Cookie(None)):
    _require_admin(ks_session)
    return hub.demo


@router.post("/api/admin/demo")
async def set_demo(body: DemoSetting, ks_session: str | None = Cookie(None)):
    _require_admin(ks_session)
    hub.demo.update(on=body.on, speed=body.speed)
    for code in list(hub.rooms):
        await hub.broadcast(code, {"type": "demo", "on": body.on})
    return hub.demo
