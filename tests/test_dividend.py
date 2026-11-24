"""배당 일정 계산 테스트."""
from datetime import date

import pytest

from backend import dividend as D


def test_business_days_skip_weekend():
    assert D._business_days_before(date(2026, 11, 30), 2) == date(2026, 11, 26)   # 월 → 목


def test_weekend_record_date_moves_to_friday():
    """기준일이 토요일이면 금요일 결제 기준: 수요일까지 산 주식, 배당락은 목요일."""
    last_buy, ex = D._buy_dates(date(2027, 3, 27))
    assert last_buy == date(2027, 3, 24) and ex == date(2027, 3, 25)


@pytest.mark.parametrize("d,k,expected", [
    (date(2026, 9, 30), 3, date(2026, 12, 31)),   # 월말은 월말로
    (date(2026, 1, 31), 1, date(2026, 2, 28)),
    (date(2026, 3, 15), 12, date(2027, 3, 15)),
])
def test_add_months(d, k, expected):
    assert D._add_months(d, k) == expected


@pytest.mark.parametrize("title,kind", [
    ("현금ㆍ현물배당결정", "decision"),
    ("현금ㆍ현물배당을 위한 주주명부폐쇄(기준일) 결정", "record"),
    ("주주명부폐쇄기간 또는 기준일 설정", "setting"),
    ("자회사의 주요경영사항(현금ㆍ현물배당결정)", None),
    ("유상증자결정", None),
])
def test_disclosure_kind(title, kind):
    assert D._kind(title) == kind


def test_parse_decision_text():
    t = "| 배당구분 | 결산배당 | 1주당 배당금(원) | 보통주식 | 1,500 | 배당기준일 | 2026-12-31 | 지급 예정일자 | 2027-04-15 |"
    p = D._parse("decision", t)
    assert p["per_share"] == 1500 and p["record"] == date(2026, 12, 31) and p["kind"] == "결산배당"


def test_parse_setting_requires_dividend_reason():
    assert D._parse("setting", "| 설정사유 | 임시주주총회 | 기준일 | 2026-12-31 |") is None
