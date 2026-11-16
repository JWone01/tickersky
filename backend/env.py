"""프로젝트 루트의 .env를 읽어 환경변수로 넣는다(이미 있는 값은 덮어쓰지 않음)."""
import os

from .db import ROOT


def load_env():
    path = ROOT / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
