"""게시판: 자유 게시판(code 없음)과 종목 토론방(code 있음), 댓글, 추천, 신고.

- 글·댓글은 회원이면 누구나 쓴다. 그 종목을 보유로 등록한 사람의 글에는 '주주' 표시가 붙는다.
- 화면에는 아이디 대신 닉네임을 쓴다. 닉네임이 없으면 회원번호로 만든 '개미-XXXX'를 쓴다.
- 채팅과 같은 금지어(링크·연락처·리딩방)를 막고, 글 30초 · 댓글 5초에 한 번만 쓸 수 있다.
- 서로 다른 회원 3명이 신고하면 자동으로 가린다. 관리자는 바로 가리고 되살릴 수 있다.
- 본문은 일반 텍스트로만 저장하고 화면도 텍스트로만 그린다(HTML을 해석하지 않음).
"""
import hashlib
import hmac
import re
import time
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Cookie, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import (BigInteger, Column, ForeignKey, Integer, MetaData, String, Table, Text, UniqueConstraint,
                        and_, delete, func, insert, or_, select, update)

from . import community as C
from .community import BLOCK, SECRET, _require, _require_admin, holdings, messages, user_from_token, users
from .db import engine as db

router = APIRouter()
meta = MetaData()
meta.reflect(db, only=["users"])  # 외래키가 users를 가리킬 수 있게

posts = Table(
    "posts", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("code", String(12), index=True),  # 비어 있으면 자유 게시판
    Column("title", String(80), nullable=False),
    Column("body", Text, nullable=False),
    Column("created", BigInteger, nullable=False),
    Column("views", Integer, nullable=False, default=0),
    Column("hidden", Integer, nullable=False, default=0),
)
comments = Table(
    "comments", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("post_id", Integer, ForeignKey("posts.id"), nullable=False, index=True),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("body", Text, nullable=False),
    Column("created", BigInteger, nullable=False),
    Column("hidden", Integer, nullable=False, default=0),
)
# 회원 × 글 연결 테이블 (한 사람이 한 글에 한 번만)
post_likes = Table(
    "post_likes", meta,
    Column("post_id", Integer, ForeignKey("posts.id"), nullable=False),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    UniqueConstraint("post_id", "user_id"),
)
reports = Table(
    "reports", meta,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("target", String(8), nullable=False),  # post · comment · chat
    Column("target_id", Integer, nullable=False),
    Column("user_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("reason", String(100), nullable=False),
    Column("created", BigInteger, nullable=False),
    UniqueConstraint("target", "target_id", "user_id"),
)
meta.create_all(db, tables=[posts, comments, post_likes, reports])

POST_GAP, COMMENT_GAP = 30, 5  # 초
AUTO_HIDE = 3  # 서로 다른 회원 신고 수
_last = {}  # (user_id, kind) → 마지막으로 쓴 시각


def nick(user_id, nickname=None):
    if nickname:
        return nickname
    return "개미-" + hmac.new(SECRET, f"nick:{user_id}".encode(), hashlib.sha256).hexdigest()[:4].upper()


def _ago(ts):
    d = time.time() - ts
    if d < 60:
        return "방금"
    if d < 3600:
        return f"{int(d // 60)}분 전"
    if d < 86400:
        return f"{int(d // 3600)}시간 전"
    return datetime.fromtimestamp(ts).strftime("%m.%d")


def _check_text(text, lo, hi, what):
    text = text.strip()
    if len(text) < lo:
        raise HTTPException(400, f"{what}을 {lo}자 이상 써 주세요")
    if len(text) > hi:
        raise HTTPException(400, f"{what}은 {hi}자까지 쓸 수 있어요")
    if BLOCK.search(text):
        raise HTTPException(400, "링크·연락처·외부 채팅방 안내는 쓸 수 없어요")
    return text


def _gap(user, kind, sec):
    if user["is_admin"]:
        return
    left = sec - (time.time() - _last.get((user["id"], kind), 0))
    if left > 0:
        raise HTTPException(429, f"{int(left) + 1}초 뒤에 다시 써 주세요")
    _last[(user["id"], kind)] = time.time()


def _holders(pairs):
    """[(user_id, code)] 중 보유로 등록된 쌍."""
    pairs = [(u, c) for u, c in pairs if c]
    if not pairs:
        return set()
    with db.connect() as c:
        rows = c.execute(select(holdings.c.user_id, holdings.c.code).where(
            or_(*[and_(holdings.c.user_id == u, holdings.c.code == code) for u, code in set(pairs)]),
            holdings.c.qty > 0)).all()
    return {(r.user_id, r.code) for r in rows}


# ---------------------------------------------------------------- 목록 · 보기

def _list_query():
    nc = select(func.count()).where(comments.c.post_id == posts.c.id, comments.c.hidden == 0).scalar_subquery()
    nl = select(func.count()).where(post_likes.c.post_id == posts.c.id).scalar_subquery()
    return (select(posts.c.id, posts.c.user_id, posts.c.code, posts.c.title, posts.c.created, posts.c.views,
                   users.c.nickname, nc.label("comments"), nl.label("likes"))
            .join(users, users.c.id == posts.c.user_id).where(posts.c.hidden == 0))


def _row(r, held, names):
    return {"id": r.id, "code": r.code, "name": names.get(r.code) if r.code else None, "title": r.title,
            "author": nick(r.user_id, r.nickname), "holder": (r.user_id, r.code) in held,
            "comments": r.comments, "likes": r.likes, "views": r.views, "ago": _ago(r.created)}


def stock_names():
    """종목 이름표. api.py가 서버를 켤 때 채운다."""
    return _names


_names: dict[str, str] = {}


@router.get("/api/posts")
def list_posts(code: str = "", sort: Literal["new", "hot"] = "new", q: str = "", limit: int = 30, offset: int = 0,
               ks_session: str | None = Cookie(None)):
    """code='' 전체 · code='free' 자유 게시판만 · code=005930 그 종목 토론방. 내가 차단한 회원의 글은 뺀다."""
    qy = _list_query()
    me = user_from_token(ks_session)
    hide = C.blocked_ids(me["id"]) if me else set()
    if hide:
        qy = qy.where(posts.c.user_id.not_in(hide))
    if code == "free":
        qy = qy.where(posts.c.code.is_(None))
    elif code:
        qy = qy.where(posts.c.code == code)
    if q.strip():
        like = f"%{q.strip()[:30]}%"
        qy = qy.where(or_(posts.c.title.like(like), posts.c.body.like(like)))
    if sort == "hot":  # 최근 7일 글 중 추천·댓글·조회가 많은 순
        qy = qy.where(posts.c.created > time.time() - 7 * 86400).order_by(
            (qy.selected_columns.likes * 3 + qy.selected_columns.comments * 2 + posts.c.views / 10).desc(),
            posts.c.id.desc())
    else:
        qy = qy.order_by(posts.c.id.desc())
    with db.connect() as c:
        rows = c.execute(qy.limit(min(limit, 100)).offset(max(offset, 0))).all()
    held = _holders([(r.user_id, r.code) for r in rows])
    return {"items": [_row(r, held, _names) for r in rows]}


@router.get("/api/posts/{pid}")
def get_post(pid: int, ks_session: str | None = Cookie(None)):
    return _detail(pid, user_from_token(ks_session), count_view=True)


def _detail(pid, me, count_view=False):
    with db.begin() as c:
        if count_view:
            c.execute(update(posts).where(posts.c.id == pid).values(views=posts.c.views + 1))
        p = c.execute(_list_query().add_columns(posts.c.body).where(posts.c.id == pid)).first()
        if not p:
            raise HTTPException(404, "글이 없거나 가려졌어요")
        hide = C.blocked_ids(me["id"]) if me else set()
        if p.user_id in hide:
            raise HTTPException(404, "안 보기로 한 회원의 글이에요 (내 계정에서 풀 수 있어요)")
        cq = (select(comments, users.c.nickname).join(users, users.c.id == comments.c.user_id)
              .where(comments.c.post_id == pid, comments.c.hidden == 0))
        if hide:
            cq = cq.where(comments.c.user_id.not_in(hide))
        cs = c.execute(cq.order_by(comments.c.id)).all()
        liked = bool(me and c.execute(select(post_likes).where(post_likes.c.post_id == pid,
                                                               post_likes.c.user_id == me["id"])).first())
    held = _holders([(p.user_id, p.code)] + [(x.user_id, p.code) for x in cs])
    mine = lambda uid: bool(me and (me["id"] == uid or me["is_admin"]))  # noqa: E731
    return {**_row(p, held, _names), "body": p.body, "liked": liked, "can_delete": mine(p.user_id),
            "comment_list": [{"id": x.id, "author": nick(x.user_id, x.nickname), "body": x.body, "ago": _ago(x.created),
                              "holder": (x.user_id, p.code) in held, "can_delete": mine(x.user_id),
                              "is_author": x.user_id == p.user_id} for x in cs]}


# ---------------------------------------------------------------- 쓰기

class NewPost(BaseModel):
    code: str | None = Field(None, pattern=r"^\d{6}$")
    title: str = Field(max_length=200)
    body: str = Field(max_length=10000)


@router.post("/api/posts")
def create_post(body: NewPost, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    title = _check_text(body.title, 2, 60, "제목")
    text = _check_text(body.body, 2, 3000, "내용")
    _gap(u, "post", POST_GAP)
    with db.begin() as c:
        pid = c.execute(insert(posts).values(user_id=u["id"], code=body.code, title=title, body=text,
                                             created=int(time.time()), views=0, hidden=0)).inserted_primary_key[0]
    return {"id": pid}


class NewComment(BaseModel):
    body: str = Field(max_length=2000)


@router.post("/api/posts/{pid}/comments")
def add_comment(pid: int, body: NewComment, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    text = _check_text(body.body, 1, 500, "댓글")
    with db.connect() as c:
        if not c.execute(select(posts.c.id).where(posts.c.id == pid, posts.c.hidden == 0)).first():
            raise HTTPException(404, "글이 없거나 가려졌어요")
    _gap(u, "comment", COMMENT_GAP)
    with db.begin() as c:
        c.execute(insert(comments).values(post_id=pid, user_id=u["id"], body=text, created=int(time.time()), hidden=0))
    return _detail(pid, u)


@router.post("/api/posts/{pid}/like")
def toggle_like(pid: int, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    with db.begin() as c:
        hit = c.execute(select(post_likes).where(post_likes.c.post_id == pid, post_likes.c.user_id == u["id"])).first()
        if hit:
            c.execute(delete(post_likes).where(post_likes.c.post_id == pid, post_likes.c.user_id == u["id"]))
        else:
            c.execute(insert(post_likes).values(post_id=pid, user_id=u["id"]))
        n = c.execute(select(func.count()).where(post_likes.c.post_id == pid)).scalar()
    return {"liked": not hit, "likes": n}


def _owner_or_admin(table, rid, u):
    with db.connect() as c:
        row = c.execute(select(table.c.user_id).where(table.c.id == rid)).first()
    if not row:
        raise HTTPException(404, "없는 글이에요")
    if row.user_id != u["id"] and not u["is_admin"]:
        raise HTTPException(403, "내가 쓴 글만 지울 수 있어요")


@router.delete("/api/posts/{pid}")
def delete_post(pid: int, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    _owner_or_admin(posts, pid, u)
    with db.begin() as c:
        c.execute(update(posts).where(posts.c.id == pid).values(hidden=1))
    return {"ok": True}


@router.delete("/api/comments/{cid}")
def delete_comment(cid: int, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    _owner_or_admin(comments, cid, u)
    with db.begin() as c:
        c.execute(update(comments).where(comments.c.id == cid).values(hidden=1))
    return {"ok": True}


# ---------------------------------------------------------------- 신고 · 관리자

TARGETS = {"post": posts, "comment": comments, "chat": messages}


class Report(BaseModel):
    target: Literal["post", "comment", "chat"]
    target_id: int
    reason: str = Field("부적절한 내용", max_length=100)


@router.post("/api/report")
def report(body: Report, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    table = TARGETS[body.target]
    with db.begin() as c:
        if not c.execute(select(table.c.id).where(table.c.id == body.target_id)).first():
            raise HTTPException(404, "없는 글이에요")
        if c.execute(select(reports.c.id).where(reports.c.target == body.target, reports.c.target_id == body.target_id,
                                                reports.c.user_id == u["id"])).first():
            return {"ok": True, "already": True}
        c.execute(insert(reports).values(target=body.target, target_id=body.target_id, user_id=u["id"],
                                         reason=body.reason.strip() or "부적절한 내용", created=int(time.time())))
        n = c.execute(select(func.count()).where(reports.c.target == body.target,
                                                 reports.c.target_id == body.target_id)).scalar()
        hidden = n >= AUTO_HIDE
        if hidden:
            c.execute(update(table).where(table.c.id == body.target_id).values(hidden=1))
    return {"ok": True, "hidden": hidden}


@router.get("/api/admin/reports")
def list_reports(ks_session: str | None = Cookie(None)):
    _require_admin(ks_session)
    with db.connect() as c:
        rows = c.execute(select(reports.c.target, reports.c.target_id, func.count().label("n"),
                                func.max(reports.c.created).label("last"), func.max(reports.c.reason).label("reason"))
                         .group_by(reports.c.target, reports.c.target_id).order_by(func.max(reports.c.created).desc())
                         .limit(50)).all()
        out = []
        for r in rows:
            t = TARGETS[r.target]
            col = t.c.title if r.target == "post" else t.c.text if r.target == "chat" else t.c.body
            x = c.execute(select(col.label("text"), t.c.hidden).where(t.c.id == r.target_id)).first()
            if x:
                out.append({"target": r.target, "target_id": r.target_id, "count": r.n, "reason": r.reason,
                            "text": x.text[:80], "hidden": bool(x.hidden), "ago": _ago(r.last)})
    return {"items": out}


class Moderate(BaseModel):
    hidden: bool


@router.post("/api/admin/{target}/{rid}")
def moderate(target: Literal["post", "comment", "chat"], rid: int, body: Moderate,
             ks_session: str | None = Cookie(None)):
    _require_admin(ks_session)
    with db.begin() as c:
        c.execute(update(TARGETS[target]).where(TARGETS[target].c.id == rid).values(hidden=int(body.hidden)))
    return {"ok": True}


# ---------------------------------------------------------------- 이 사람 글 안 보기

class BlockReq(BaseModel):
    target: Literal["post", "comment", "chat"]
    target_id: int


@router.post("/api/me/blocks")
def block_author(body: BlockReq, ks_session: str | None = Cookie(None)):
    """글·댓글·채팅 한 줄의 글쓴이를 내 화면에서 뺀다. 상대에게는 알리지 않고, 회원 번호도 내보내지 않는다."""
    u = _require(ks_session)
    table = TARGETS[body.target]
    with db.connect() as c:
        row = c.execute(select(table.c.user_id).where(table.c.id == body.target_id)).first()
        if not row:
            raise HTTPException(404, "없는 글이에요")
        who = c.execute(select(users.c.id, users.c.nickname, users.c.is_admin).where(users.c.id == row.user_id)).first()
        anon = (c.execute(select(messages.c.anon, messages.c.code).where(messages.c.id == body.target_id)).first()
                if body.target == "chat" else None)
    if who.id == u["id"]:
        raise HTTPException(400, "내 글은 숨길 수 없어요")
    if who.is_admin:
        raise HTTPException(400, "운영자 글은 숨길 수 없어요")
    label = (f"채팅 {anon.anon} · {_names.get(anon.code, anon.code)}" if anon else nick(who.id, who.nickname))
    C.add_block(u["id"], who.id, label)
    return {"ok": True, "label": label}


@router.get("/api/me/blocks")
def my_blocks(ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    with db.connect() as c:
        rows = c.execute(select(C.user_blocks.c.id, C.user_blocks.c.label, C.user_blocks.c.created)
                         .where(C.user_blocks.c.user_id == u["id"]).order_by(C.user_blocks.c.id.desc())).all()
    return {"items": [{"id": r.id, "label": r.label, "date": datetime.fromtimestamp(r.created).strftime("%Y.%m.%d")}
                      for r in rows]}


@router.delete("/api/me/blocks/{bid}")
def unblock(bid: int, ks_session: str | None = Cookie(None)):
    u = _require(ks_session)
    C.remove_block(u["id"], bid)
    return my_blocks(ks_session)


# ---------------------------------------------------------------- 회원 탈퇴

class Withdraw(BaseModel):
    password: str = Field(min_length=1, max_length=100)


@router.post("/api/me/withdraw")
def withdraw(body: Withdraw, ks_session: str | None = Cookie(None)):
    """회원 탈퇴: 비밀번호를 한 번 더 확인하고 계정과 그 회원이 남긴 기록을 모두 지운다
    (보유 종목·관심종목·글·댓글·추천·신고·채팅·차단 목록·로그인 세션). 되돌릴 수 없다."""
    u = _require(ks_session)
    if u["is_admin"]:
        raise HTTPException(400, "관리자 계정은 여기서 지울 수 없어요")
    with db.connect() as c:
        pw = c.execute(select(users.c.pw_hash).where(users.c.id == u["id"])).scalar()
    if not C._check_pw(body.password, pw):
        raise HTTPException(401, "비밀번호가 맞지 않아요")
    uid = u["id"]
    with db.begin() as c:
        mine = select(posts.c.id).where(posts.c.user_id == uid).scalar_subquery()
        my_cm = select(comments.c.id).where(or_(comments.c.user_id == uid, comments.c.post_id.in_(mine))).scalar_subquery()
        my_ch = select(messages.c.id).where(messages.c.user_id == uid).scalar_subquery()
        c.execute(delete(reports).where(or_(and_(reports.c.target == "post", reports.c.target_id.in_(mine)),
                                            and_(reports.c.target == "comment", reports.c.target_id.in_(my_cm)),
                                            and_(reports.c.target == "chat", reports.c.target_id.in_(my_ch)))))
        c.execute(delete(comments).where(or_(comments.c.user_id == uid, comments.c.post_id.in_(mine))))
        c.execute(delete(post_likes).where(or_(post_likes.c.user_id == uid, post_likes.c.post_id.in_(mine))))
        c.execute(delete(reports).where(reports.c.user_id == uid))
        c.execute(delete(posts).where(posts.c.user_id == uid))
        c.execute(delete(messages).where(messages.c.user_id == uid))
        c.execute(delete(holdings).where(holdings.c.user_id == uid))
        c.execute(delete(C.watchlist).where(C.watchlist.c.user_id == uid))
        c.execute(delete(C.user_blocks).where(or_(C.user_blocks.c.user_id == uid, C.user_blocks.c.blocked_id == uid)))
        c.execute(delete(C.sessions).where(C.sessions.c.user_id == uid))
        c.execute(delete(users).where(users.c.id == uid))
    C.forget_user(uid)
    return {"ok": True}
