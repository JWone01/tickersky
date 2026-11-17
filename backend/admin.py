"""관리자 계정 만들기.

    .venv/bin/python -m backend.admin create 아이디          # 새 관리자 (비밀번호 자동 생성, 한 번만 출력)
    .venv/bin/python -m backend.admin promote 아이디         # 기존 회원을 관리자로
    .venv/bin/python -m backend.admin password 아이디        # 비밀번호 새로 만들기

관리자는 보유 없이 '운영자'로 채팅할 수 있고, 글 숨기기와 데모 대화 켜기·끄기를 할 수 있다.
"""
import secrets
import sys
import time

from sqlalchemy import insert, select, update

from .community import _hash_pw, users
from .db import engine as db


def main(cmd, name):
    pw = secrets.token_urlsafe(12)
    with db.begin() as c:
        row = c.execute(select(users).where(users.c.username == name)).first()
        if cmd == "create":
            if row:
                sys.exit(f"이미 있는 아이디입니다: {name} (promote 또는 password를 쓰세요)")
            c.execute(insert(users).values(username=name, pw_hash=_hash_pw(pw), created=int(time.time()),
                                           is_admin=1, is_bot=0))
        elif not row:
            sys.exit(f"없는 아이디입니다: {name}")
        elif cmd == "promote":
            c.execute(update(users).where(users.c.id == row.id).values(is_admin=1))
            print(f"{name}을(를) 관리자로 바꿨습니다")
            return
        elif cmd == "password":
            c.execute(update(users).where(users.c.id == row.id).values(pw_hash=_hash_pw(pw)))
        else:
            sys.exit(__doc__)
    print(f"아이디: {name}\n비밀번호: {pw}\n(이 비밀번호는 다시 보여주지 않습니다)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
