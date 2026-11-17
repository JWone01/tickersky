"""데모 대화: 봇 회원들이 종목방에 생방송 채팅처럼 글을 올린다.

- 화면을 보여주기 위한 체험용이다. 글은 chat_messages에 demo=1로 저장되고 화면에 '데모 대화' 표시가 붙는다.
- 봇은 users.is_bot=1, 비밀번호가 없어 로그인할 수 없다.
- 봇의 보유 수량·평균 단가는 (봇, 종목)마다 고정된 난수로 정해서, 같은 봇의 수익률은 주가를 따라 움직인다.
- 매수·매도를 권하는 문장은 넣지 않는다.
- 사람이 보고 있는 종목방에만 글을 올린다. 방이 처음 열리면 최근 대화 40개를 채운다.

켜기: .env에 DEMO_CHAT=1 (속도 DEMO_CHAT_SPEED=slow|normal|fast) 또는 관리자 계정 → 내 계정 → 데모 대화.
지우기: .venv/bin/python -m backend.demo_chat clear
"""
import asyncio
import hashlib
import random
import sys
import time

from sqlalchemy import delete, func, insert, select

from . import realtime
from .community import _public, anon_name, messages, users
from .db import engine as db

BOTS = 200
RATE = {"slow": 0.6, "normal": 2.0, "fast": 5.0}  # 방 하나에 초당 평균 글 수
KEEP = 400  # 방마다 남겨 둘 데모 글 수

COMMON = [
    "오늘 거래량 엄청나네요", "다들 점심 드셨나요", "호가창 보는 재미가 있네요", "장 마감까지 지켜봅니다",
    "뉴스 나온 거 있나요?", "외국인 움직임 보는 중", "오늘은 조용하네", "체결 속도 빠르다",
    "여기 채팅 처음 와봐요", "다들 평단 어떻게 되세요", "실적 발표 언제였죠?", "업종 전체가 비슷하게 움직이네요",
    "차트 보니까 박스권이네요", "오늘 코스피 분위기 별로네요", "장기로 보고 있습니다", "배당 기대 중",
    "기관 수급 확인해 보세요", "변동성 크니까 조심들 하세요", "ㅋㅋㅋㅋ", "와 방금 큰 체결 봤어요",
    "커피 한 잔 하면서 봅니다", "회사 IR 자료 읽어봤는데 괜찮더라고요", "시총 대비 이익 생각하면 흥미롭네요",
    "오늘도 버팁니다", "멘탈 관리 중", "공시 확인하신 분?", "5일선 근처네요", "거래대금 터지는 중",
]
UP = [
    "오 올라간다", "빨간불 좋네요", "가즈아~", "드디어 움직이네", "탈출각 보입니다", "수익 전환했어요 ㅎㅎ",
    "고점 갱신하나요?", "오늘 분위기 좋네요", "이 맛에 주식하지", "평단 회복!", "쭉 가자", "🔥🔥🔥",
]
DOWN = [
    "아 파란불..", "흔들리네요", "물렸습니다 ㅠㅠ", "멘탈 나갈 것 같아요", "버티는 중입니다", "오늘 왜 이래요",
    "시장 전체가 빠지네요", "존버합니다", "손이 떨리네요", "이것도 지나가겠죠", "😭", "하락폭 크네요",
]
QUESTION = [
    "다들 몇 주 들고 계세요?", "이거 왜 오르는 거예요?", "왜 빠지는지 아시는 분?", "목표가 얼마로 보세요?",
    "증권사 리포트 나왔나요?", "내일 일정 있나요?", "외국인 순매수인가요?",
]


def ensure_bots():
    """봇 회원 BOTS명을 만들고 id 목록을 돌려준다."""
    with db.begin() as c:
        ids = [r.id for r in c.execute(select(users.c.id).where(users.c.is_bot == 1).order_by(users.c.id))]
        for i in range(len(ids), BOTS):
            ids.append(c.execute(insert(users).values(
                username=f"demo_bot_{i:04d}", pw_hash="!bot", created=int(time.time()),
                is_admin=0, is_bot=1)).inserted_primary_key[0])
    return ids


def _seed(uid, code):
    return int(hashlib.sha256(f"{uid}:{code}".encode()).hexdigest()[:12], 16)


def profile(uid, code, price):
    """(봇, 종목)마다 고정된 수량과 평균 단가."""
    r = random.Random(_seed(uid, code))
    qty = r.choice([1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30, 40, 50, 70, 100, 120, 150, 200, 300, 500, 800, 1000, 2400])
    avg = price / (1 + r.uniform(-0.35, 0.45))  # 수익률이 대략 -35% ~ +45% 사이
    avg = round(avg, -1 if price < 10000 else -2)
    return qty, avg


def pick_text(move, name):
    pools = [COMMON] * 5 + [QUESTION]
    if move > 0:
        pools += [UP] * 4
    elif move < 0:
        pools += [DOWN] * 4
    else:
        pools += [UP, DOWN]
    t = random.choice(random.choice(pools))
    if name and random.random() < 0.08:
        t = f"{name} {t}"
    return t


def make_rows(bot_ids, code, quote, n, move, created=None):
    price = (quote or {}).get("price")
    name = (quote or {}).get("name")
    rows = []
    for _ in range(n):
        uid = random.choice(bot_ids)
        ret = None
        qty = 10
        if price:
            qty, avg = profile(uid, code, price)
            ret = round((price / avg - 1) * 100, 2)
        rows.append({"code": code, "user_id": uid, "anon": anon_name(uid, code), "qty": qty, "ret_pct": ret,
                     "verified": int(random.random() < 0.25), "text": pick_text(move, name),
                     "created": created or int(time.time()), "demo": 1, "admin": 0, "hidden": 0})
    return rows


def save(rows):
    """저장하고 화면용 dict 목록을 돌려준다."""
    out = []
    with db.begin() as c:
        for row in rows:
            mid = c.execute(insert(messages).values(**row)).inserted_primary_key[0]
            out.append(_public(c.execute(select(messages).where(messages.c.id == mid)).first()))
    return out


def backfill(bot_ids, code, quote, n=40):
    """방이 처음 열렸을 때 최근 10분 대화를 채운다 (최근 10분에 데모 글이 적을 때만)."""
    since = int(time.time()) - 600
    with db.connect() as c:
        have = c.execute(select(func.count()).select_from(messages).where(
            messages.c.code == code, messages.c.demo == 1, messages.c.created >= since)).scalar()
    if have >= n // 2:
        return []
    now = int(time.time())
    rows = []
    for i in range(n):
        rows += make_rows(bot_ids, code, quote, 1, random.choice([1, -1, 0]), created=now - (n - i) * 15)
    return save(rows)


def prune():
    """방마다 최근 KEEP개만 남기고 오래된 데모 글을 지운다."""
    with db.begin() as c:
        for (code,) in c.execute(select(messages.c.code).where(messages.c.demo == 1).distinct()).all():
            cut = c.execute(select(messages.c.id).where(messages.c.code == code, messages.c.demo == 1)
                            .order_by(messages.c.id.desc()).offset(KEEP).limit(1)).scalar()
            if cut:
                c.execute(delete(messages).where(messages.c.code == code, messages.c.demo == 1,
                                                 messages.c.id <= cut))


async def run(hub, step=0.25):
    """허브 옆에서 도는 루프. 켜져 있고 사람이 보고 있는 방에만 글을 올린다."""
    bot_ids = await asyncio.to_thread(ensure_bots)
    filled, last_price, last_prune = set(), {}, time.time()
    while True:
        await asyncio.sleep(step)
        if not hub.demo["on"]:
            filled.clear()
            continue
        rate = RATE.get(hub.demo["speed"], RATE["normal"])
        for code in [c for c, s in hub.rooms.items() if s]:
            q = hub.last.get(code)
            if code not in filled:
                filled.add(code)
                if not q:  # 첫 시세가 오기 전이면 직접 받아 수량·수익률이 제대로 붙게 한다
                    try:
                        q = (await asyncio.to_thread(realtime.quotes, [code])).get(code)
                    except Exception:
                        q = None
                old = await asyncio.to_thread(backfill, bot_ids, code, q)
                if old:
                    await hub.broadcast(code, {"type": "reload"})
            p = (q or {}).get("price")
            move = 0 if p is None or code not in last_price else (p > last_price[code]) - (p < last_price[code])
            if p is not None:
                last_price[code] = p
            # 가격이 움직인 순간에는 글이 몰린다 (생방송 채팅처럼)
            lam = rate * step * (2.5 if move else 1.0) * random.uniform(0.5, 1.5)
            n = sum(1 for _ in range(8) if random.random() < lam / 8)
            if n:
                rows = make_rows(bot_ids, code, q, n, move)
                for m in await asyncio.to_thread(save, rows):
                    await hub.broadcast(code, {"type": "chat", **m})
        if time.time() - last_prune > 60:
            last_prune = time.time()
            await asyncio.to_thread(prune)


if __name__ == "__main__":
    if sys.argv[1:] == ["clear"]:
        with db.begin() as c:
            n = c.execute(delete(messages).where(messages.c.demo == 1)).rowcount
        print(f"데모 글 {n}개를 지웠습니다")
    else:
        print(__doc__)
