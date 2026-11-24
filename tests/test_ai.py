"""AI 안전장치 테스트 (실제 API를 부르지 않고 가짜 답으로)."""
import types

import pytest

from backend import ai


@pytest.mark.parametrize("sentence,banned", [
    ("지금은 삼성전자를 매수할 때예요", True),
    ("반도체 비중 확대를 추천해요", True),
    ("목표가는 20만원이에요", True),
    ("코스피가 더 오를 것으로 보여요", True),
    ("외국인이 7,293억 원을 순매수했어요", False),   # '순매수'는 사실 전달이라 허용
    ("개인은 2조 원을 순매도했어요", False),
    ("시장 분위기는 공포 구간이에요", False),
])
def test_banned_phrases(sentence, banned):
    assert ai.banned(sentence) == banned


def test_briefing_drops_unsourced_and_banned(monkeypatch):
    facts = [{"id": "score", "label": "점수", "value": "34점"}, {"id": "flows", "label": "수급", "value": "외국인 +7천억"}]
    fake = {"sentences": [
        {"text": "분위기는 34점 공포예요.", "sources": ["score"]},
        {"text": "지금이 매수 기회예요.", "sources": ["score"]},          # 금지 표현 → 버림
        {"text": "금리가 내려갔어요.", "sources": ["rate"]},              # 없는 근거 → 버림
    ]}
    monkeypatch.setattr(ai, "_ask", lambda *a, **k: (fake, types.SimpleNamespace(input_tokens=1, output_tokens=1)))
    monkeypatch.setattr(ai, "_log_usage", lambda *a: None)
    ai._brief.update(at=0, data=None)
    out = ai.briefing(facts)
    assert [s["text"] for s in out["sentences"]] == ["분위기는 34점 공포예요."]
    assert out["sentences"][0]["sources"][0]["value"] == "34점"
    assert out["dropped"] == 2


def test_disabled_without_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert ai.enabled() is False
