"""뉴스 그룹 판단·제목 속 종목 찾기 테스트."""
import pytest

from backend import news as N


@pytest.mark.parametrize("name,group", [
    ("SK하이닉스", "SK"), ("SK증권", None), ("KT", "KT"), ("KT&G", None),
    ("HD현대중공업", "HD현대"), ("HDC", None), ("기아", "현대차"), ("LS증권", None),
])
def test_group_of(name, group):
    assert N.group_of(name) == group


def test_find_stocks_longest_first():
    names = ["SK", "SK하이닉스", "삼성전자"]
    assert N._find_stocks("SK하닉 신고가, 삼전도 반등", names) == ["SK하이닉스", "삼성전자"]
    assert N._find_stocks("삼전닉스 동반 강세", names) == ["삼성전자", "SK하이닉스"]
