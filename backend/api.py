"""FastAPI 서버. 파이프라인이 저장한 DB를 읽어 화면용 JSON을 돌려준다.
경로는 기능별로 backend/routes/에 나뉘어 있고, 여기서는 앱을 만들고 붙이기·예약 작업·화면 파일만 맡는다.

    .venv/bin/uvicorn backend.api:app --port 5281
"""
import threading
from pathlib import Path

from fastapi import Cookie, FastAPI

from . import board, dividend, scheduler, sectors
from .community import _require_admin, router as community_router
from .env import load_env

load_env()
from .state import S  # noqa: E402  (load_env 뒤에 읽어야 KRX·AI 설정이 들어간다)
from .routes import ai_routes, fx, market, mine, stocks  # noqa: E402

app = FastAPI(title="TickerSky 주식날씨 API")
app.include_router(community_router)
app.include_router(board.router)
for _m in (market, stocks, fx, mine, ai_routes):
    app.include_router(_m.router)


# 배당 빠른 순 정렬을 위해 대상 종목의 배당 일정을 뒤에서 미리 채운다 (DB에 있으면 바로 끝남)
threading.Thread(target=dividend.warm, args=(list(S.signals.index),), daemon=True).start()

# '어떤 업종이 올랐나'를 눌렀을 때 보여줄 업종 구성 종목
threading.Thread(target=sectors.load, args=(S.idx.index[-1].strftime("%Y-%m-%d"),), daemon=True).start()

# ---------------------------------------------------------------- 갱신

@app.post("/api/refresh")
def refresh(ks_session: str | None = Cookie(None)):
    """데이터 다시 받기(약 2분, KRX 요청이 많다). 관리자만. 자동 수집과 같은 낮은 우선순위 프로세스로 돈다."""
    _require_admin(ks_session)
    if S.refreshing:
        return {"status": "running"}

    def job():
        S.refreshing = True
        try:
            if scheduler.run_pipeline("관리자"):
                S.load()
        finally:
            S.refreshing = False

    threading.Thread(target=job, daemon=True).start()
    return {"status": "started"}

# 평일 장 마감 뒤(기본 16:30) 하루 한 번 자동 수집 (AUTO_REFRESH=0이면 끔)
scheduler.start(S, S.load)

@app.get("/api/status")
def status():
    return {"refreshing": S.refreshing, "asof": S.idx.index[-1].strftime("%Y-%m-%d")}

# ---------------------------------------------------------------- 화면 (배포용)
# `npm run build`로 만든 dist/가 있으면 이 서버 하나가 화면까지 같이 보낸다 (개발 중에는 Vite 5280이 화면을 맡는다).
# API·웹소켓 경로를 모두 등록한 뒤에 붙여야 /api 요청을 가로채지 않는다.
_DIST = Path(__file__).resolve().parent.parent / "dist"

if _DIST.is_dir():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="web")
