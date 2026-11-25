"""시연용 가상 포트폴리오. 지정한 계정의 보유 종목을 '분산된 가상 데이터'로 채운다.

    .venv/bin/python -m backend.demo_portfolio seed admin --target 14.5 --amount 82000000
    .venv/bin/python -m backend.demo_portfolio clear admin

- 지금 시세를 받아, 종목별 수익률(−7%~+40%)을 다르게 주면서 전체 수익률이 target%가 되도록 평균 단가를 정한다.
  주가는 매일 바뀌므로 시연 직전에 seed를 다시 돌리면 다시 target%에 맞춰진다.
- 실제 거래가 아닌 시연용 데이터다. 공개 전 clear로 지운다 (docs/공개전_할일.txt).
- 사고팔라는 뜻이 아니라, 분산된 포트폴리오가 화면(내 주식 위험도·AI 코멘트·포트폴리오 분석)에서 어떻게 보이는지 보여 주는 용도.
"""
import sys
import time

from sqlalchemy import delete, insert, select

from . import realtime
from .community import holdings, users
from .db import engine as db

# (코드, 이름, 원금 비중, 종목 수익률 %) — 업종이 겹치지 않게 12종목, 8개 업종
PLAN = [
    ("005930", "삼성전자", 0.16, 12), ("000660", "SK하이닉스", 0.10, 40), ("105560", "KB금융", 0.10, 22),
    ("005380", "현대차", 0.10, 9), ("068270", "셀트리온", 0.09, 19), ("003490", "대한항공", 0.09, 6),
    ("034730", "SK", 0.08, 25), ("207940", "삼성바이오로직스", 0.08, -4), ("086280", "현대글로비스", 0.07, 11),
    ("032640", "LG유플러스", 0.05, 3), ("041510", "에스엠", 0.04, -7), ("086790", "하나금융지주", 0.04, 19),
]


def _tick(p):
    """평균 단가를 호가 단위 비슷하게 반올림."""
    step = 1000 if p >= 500000 else 100 if p >= 50000 else 50 if p >= 10000 else 10
    return round(p / step) * step


def build(prices, amount, target):
    """비중·종목 수익률로 수량·평균 단가를 정하고, 전체 수익률이 target이 되게 종목 수익률을 한꺼번에 조정한다."""
    base = sum(w * r for _, _, w, r in PLAN)
    shift = target - base  # 모든 종목에 같은 폭을 더해 전체를 맞춘다
    rows = []
    for code, name, w, r in PLAN:
        p = prices[code]
        avg = _tick(p / (1 + (r + shift) / 100))
        qty = max(1, round(amount * w / avg))
        rows.append({"code": code, "name": name, "qty": qty, "avg": float(avg), "price": p})
    cost = sum(x["qty"] * x["avg"] for x in rows)
    value = sum(x["qty"] * x["price"] for x in rows)
    return rows, cost, value


def seed(username, amount=82_000_000, target=14.5):
    with db.connect() as c:
        uid = c.execute(select(users.c.id).where(users.c.username == username)).scalar()
    if not uid:
        raise SystemExit(f"{username} 계정이 없어요")
    q = realtime.quotes([c for c, *_ in PLAN])
    prices = {c: q[c]["price"] for c, *_ in PLAN if q.get(c, {}).get("price")}
    missing = [c for c, *_ in PLAN if c not in prices]
    if missing:
        raise SystemExit(f"시세를 못 받은 종목: {missing}")
    rows, cost, value = build(prices, amount, target)
    with db.begin() as c:
        c.execute(delete(holdings).where(holdings.c.user_id == uid))
        for x in rows:
            c.execute(insert(holdings).values(user_id=uid, code=x["code"], qty=x["qty"], avg_price=x["avg"],
                                              source="manual", updated=int(time.time())))
    return rows, cost, value


def clear(username):
    with db.begin() as c:
        uid = c.execute(select(users.c.id).where(users.c.username == username)).scalar()
        return c.execute(delete(holdings).where(holdings.c.user_id == uid)).rowcount if uid else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 2:
        sys.exit(__doc__)
    if a[0] == "clear":
        print(f"{a[1]} 보유 종목 {clear(a[1])}개를 지웠어요")
    else:
        target = float(a[a.index("--target") + 1]) if "--target" in a else 14.5
        amount = int(a[a.index("--amount") + 1]) if "--amount" in a else 82_000_000
        rows, cost, value = seed(a[1], amount, target)
        for x in rows:
            print(f"  {x['name']:<10} {x['qty']:>6}주  평균 {x['avg']:>11,.0f}  지금 {x['price']:>11,.0f}  "
                  f"{(x['price'] / x['avg'] - 1) * 100:+6.1f}%  원금 {x['qty'] * x['avg'] / cost * 100:4.1f}%")
        print(f"원금 {cost:,.0f}원 → 평가 {value:,.0f}원, 수익 {value - cost:+,.0f}원 ({(value / cost - 1) * 100:+.2f}%)")
