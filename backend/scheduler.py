"""매일 자동 수집: 평일 장 마감 뒤 한 번 데이터 수집(backend.pipeline)을 돌리고 API가 새 자료를 읽게 한다.

- 공용 서버에 부담을 주지 않도록 수집은 API와 다른 프로세스에서 가장 낮은 우선순위로 돌린다:
  `nice -n 19 ionice -c3 timeout 300 python -m backend.pipeline` (ionice가 없는 환경에서는 nice만).
- 자동 수집에서는 쓰지 않는 새 지수 후보(전 종목 시세 이어 받기)를 건너뛰어 가볍게 한다(PIPELINE_SKIP_V2=1).
- 시각은 한국 시간. 기본 평일 16:30 이후 하루 한 번(AUTO_REFRESH_AT). 마지막으로 돈 날짜를 파일에 적어 두어
  서버를 다시 켜도 같은 날 두 번 돌지 않는다. 공휴일에도 돌지만 새 자료가 없을 뿐 해는 없다.
- 끄기: .env에 AUTO_REFRESH=0. 기록: data/auto_refresh.log
"""
import os
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from .db import ROOT

KST = ZoneInfo("Asia/Seoul")
STAMP = ROOT / "data" / ".last_auto_refresh"
LOG = ROOT / "data" / "auto_refresh.log"
TIMEOUT = 300  # 초. 보통 2분이면 끝난다


def enabled():
    return os.environ.get("AUTO_REFRESH", "1") not in ("0", "", "false")


def _at():
    h, m = os.environ.get("AUTO_REFRESH_AT", "16:30").split(":")
    return int(h), int(m)


def command():
    """낮은 우선순위로 수집을 돌리는 명령."""
    cmd = ["nice", "-n", "19"]
    if shutil.which("ionice"):
        cmd += ["ionice", "-c3"]
    return cmd + ["timeout", str(TIMEOUT), sys.executable, "-m", "backend.pipeline"]


def run_pipeline(reason="수동"):
    """수집을 따로 프로세스로 돌리고 성공 여부를 돌려준다. 출력은 기록 파일에 덧붙인다."""
    LOG.parent.mkdir(exist_ok=True)
    t = time.time()
    with open(LOG, "a") as f:
        f.write(f"\n=== {datetime.now(KST):%Y-%m-%d %H:%M} {reason} 수집 시작\n")
        f.flush()
        env = {**os.environ, "PIPELINE_SKIP_V2": "1", "PYTHONUNBUFFERED": "1"}
        code = subprocess.run(command(), cwd=ROOT, stdout=f, stderr=subprocess.STDOUT, env=env).returncode
        f.write(f"=== 끝 (코드 {code}, {time.time() - t:.0f}초)\n")
    return code == 0


def due(now, last):
    """지금 돌 차례인가: 평일, 정한 시각 이후, 오늘 아직 안 돔."""
    h, m = _at()
    return now.weekday() < 5 and (now.hour, now.minute) >= (h, m) and last != now.strftime("%Y-%m-%d")


def _last():
    return STAMP.read_text().strip() if STAMP.exists() else None


def start(state, reload):
    """API 서버가 켜질 때 부른다. state.refreshing으로 수동 새로고침과 겹치지 않게 한다."""
    if not enabled():
        return

    def loop():
        while True:
            try:
                now = datetime.now(KST)
                if due(now, _last()) and not state.refreshing:
                    STAMP.write_text(now.strftime("%Y-%m-%d"))  # 실패해도 그날 다시 돌지 않게 먼저 적는다
                    state.refreshing = True
                    try:
                        if run_pipeline("자동"):
                            reload()
                    finally:
                        state.refreshing = False
            except Exception as e:  # 예약 작업이 죽어도 서버는 계속
                with open(LOG, "a") as f:
                    f.write(f"자동 수집 오류: {type(e).__name__}: {e}\n")
            time.sleep(60)

    threading.Thread(target=loop, daemon=True, name="auto-refresh").start()
