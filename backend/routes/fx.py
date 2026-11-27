"""환율 API: 홈 카드, 통화별 화면(고시·분봉·일봉), 실시간 고시."""
import time

from fastapi import APIRouter
from fastapi import HTTPException

from .. import fx
from ..state import r, S

router = APIRouter()


# ---------------------------------------------------------------- 환율

_fx = {"at": 0.0, "data": None}


@router.get("/api/fx")
def fx_view():
    """달러·엔·유로·위안 환율과 오늘 외국인 순매수. 2분 보관."""
    if time.time() - _fx["at"] > 120 or _fx["data"] is None:
        foreign = None
        if S.flows is not None and len(S.flows):
            last = S.flows[S.flows["date"] == S.flows["date"].max()]
            foreign = {"date": S.flows["date"].max().strftime("%Y-%m-%d"), "amount": r(last["foreign"].sum() / 1e8, 0)}
        try:
            _fx["data"] = fx.snapshot(foreign)
        except Exception as e:
            if _fx["data"] is None:
                raise HTTPException(503, f"환율을 불러오지 못했어요 ({e})")
        _fx["at"] = time.time()
    return _fx["data"]


@router.get("/api/fx/{key}")
def fx_detail(key: str, k: int = 1):
    """환율 상세: 지금 고시 값, 오늘 k분 봉, 최근 10년 일봉, 52주 최고·최저."""
    key = key.upper()
    if key not in fx.NAVER_CODE:
        raise HTTPException(404, "USD·JPY·EUR·CNY 중에서 골라 주세요")
    try:
        now = fx.live(key)
        intra = fx.intraday(key, max(1, min(k, 60)))
    except Exception as e:
        now, intra = None, {"bars": [], "prev_close": None, "error": str(e)}
    days = fx.daily(key)
    last = days[-252:]
    return {"key": key, "live": now, "intraday": intra, "daily": days,
            "high52": max(x["c"] for x in last), "low52": min(x["c"] for x in last),
            "month_pct": r((days[-1]["c"] / days[-22]["c"] - 1) * 100), "year_pct": r((days[-1]["c"] / days[-252]["c"] - 1) * 100)}


@router.get("/api/fx-live")
def fx_live_all():
    """네 통화의 지금 고시 값 (환율 화면 목록용, 10초 보관)."""
    out = []
    for key in fx.NAVER_CODE:
        try:
            out.append(fx.live(key))
        except Exception:
            pass
    return {"items": out}
