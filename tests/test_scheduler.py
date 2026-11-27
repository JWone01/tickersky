"""매일 자동 수집 시각 판단 테스트 (실제로 수집하지 않음)."""
from datetime import datetime

from backend import scheduler as S
from backend.scheduler import KST


def test_due_only_weekdays_after_time_once_a_day(monkeypatch):
    monkeypatch.setenv("AUTO_REFRESH_AT", "16:30")
    fri = datetime(2026, 11, 27, 16, 31, tzinfo=KST)
    assert S.due(fri, None)
    assert S.due(fri, "2026-11-26")
    assert not S.due(fri, "2026-11-27")                                   # 오늘 이미 돎
    assert not S.due(datetime(2026, 11, 27, 16, 29, tzinfo=KST), None)   # 아직 이름
    assert not S.due(datetime(2026, 11, 28, 17, 0, tzinfo=KST), None)    # 토요일


def test_command_is_low_priority_with_timeout():
    cmd = S.command()
    assert cmd[:3] == ["nice", "-n", "19"]
    assert "timeout" in cmd and cmd[cmd.index("timeout") + 1] == str(S.TIMEOUT)
    assert cmd[-2:] == ["-m", "backend.pipeline"]


def test_can_be_turned_off(monkeypatch):
    monkeypatch.setenv("AUTO_REFRESH", "0")
    assert not S.enabled()
