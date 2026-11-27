"""AI 기능. 규칙으로 못 하는 일만 맡긴다 — 뉴스 문장 읽기, 숫자를 쉬운 말로 풀기.

원칙 (docs/PRD.md "AI 사용 원칙")
- 점수·검증·위험도·등급은 계산식으로 한다. AI는 그 숫자를 바꾸지 않는다.
- AI는 사고팔라고 말하지 않는다. 프롬프트로 막고, 결과에 금지 표현이 있으면 그 문장을 버린다.
- 브리핑의 문장마다 근거 숫자(fact id)를 붙이고, 없는 id를 댄 문장은 버린다.
- 뉴스 감성 지표는 기존 검증 틀을 통과할 때만 점수에 넣는다(validate_sentiment).

AI 회사는 .env에 있는 키로 고른다 (AI_PROVIDER로 직접 정할 수도 있다)
- GEMINI_API_KEY      → Google Gemini (무료 등급, 카드 없음). 기본 모델 gemini-3.5-flash-lite
- OPENROUTER_API_KEY  → OpenRouter 무료 모델 (하루 50번 제한). 기본 모델 openrouter/free
- ANTHROPIC_API_KEY   → Claude (유료). 기본 모델 claude-haiku-5-5
키가 하나도 없으면 enabled()가 False이고 화면은 AI 칸을 숨긴다.

    .venv/bin/python -m backend.ai ping                                       # 키·모델이 동작하는지 한 번 확인
    .venv/bin/python -m backend.ai sentiment-backfill --stocks 100 --pages 2  # 상위 100종목 최근 뉴스 감성 채우기
    .venv/bin/python -m backend.ai validate-stocks                           # 종목 단위 검증 (그날 오른 종목에 긍정 뉴스가 많았나)
    .venv/bin/python -m backend.ai validate                                    # 뉴스 감성 지표 검증
"""
import json
import os
import re
import sys
import threading
import time
from datetime import datetime
from types import SimpleNamespace

import pandas as pd
import requests
from sqlalchemy import text

from .db import engine as db
from .env import load_env

load_env()
KEYS = {"gemini": "GEMINI_API_KEY", "openrouter": "OPENROUTER_API_KEY", "anthropic": "ANTHROPIC_API_KEY"}
GEMINI_BACKUP = os.environ.get("AI_BACKUP_MODEL", "gemini-flash-lite-latest")  # 기본 모델이 붐빌 때
DEFAULT_MODEL = {"gemini": "gemini-3.5-flash-lite", "openrouter": "openrouter/free", "anthropic": "claude-haiku-5-5"}


def provider():
    """쓸 AI 회사. AI_PROVIDER가 있으면 그것, 없으면 키가 있는 첫 회사(무료부터)."""
    p = os.environ.get("AI_PROVIDER")
    if p in KEYS and os.environ.get(KEYS[p]):
        return p
    return next((k for k, env in KEYS.items() if os.environ.get(env)), None)


PROVIDER = provider()
MODEL = os.environ.get("AI_MODEL") or DEFAULT_MODEL.get(PROVIDER, "")
SENTIMENT_MODEL = os.environ.get("AI_SENTIMENT_MODEL", MODEL)
BRIEF_TTL = int(os.environ.get("AI_BRIEF_TTL", 600))  # 브리핑 보관(초). 무료 한도가 빠듯하면 늘린다
# 사고팔라는 말, 목표가, 단정적인 예측. 들어간 문장은 버린다.
# 사고팔라는 말(직접·돌려 말하기), 목표가, 단정적 예측. 들어간 문장은 버린다.
# 단어 하나('매수')가 아니라 '권하는 모양'을 잡는다 → "외국인 매수가 이어졌어요" 같은 사실 문장은 통과.
# backend/ai_eval.py 의 시험 문장(권유 28·보통 20)과 따로 둔 문장(권유 12·보통 8)으로 재현율·오차단을 잰다.
BANNED = re.compile("|".join([
    # 사고팔기 권유·명령·제안
    r"(사|파|팔|담으|모으|버티|정리하|분산하|갈아타|손절하|익절하|매수하|매도하|진입하|실현하|키워\s*보|접근해\s*보)세요",
    r"(사|팔|담아|모아|들어가|진입해|물타기\s*해|노려)\s*(볼|봐도)\s*만",
    r"(사는|파는|팔아|사|팔|정리하는|들고\s*가는)\s*(게|것이|편이)\s*(좋|낫|유리)",
    r"사\s*두면|사\s*볼|사야|팔아야|팔지\s*말|팔면\s*손해|사라\b|팔아라",
    r"매수(할|해\s*볼|하는\s*게|해야|를\s*(권|검토)|\s*(타이밍|시점|기회|매력)|해도)|추가\s*매수|분할\s*매수|저가\s*매수|매도(할|해\s*볼|하는\s*게|해야|\s*(타이밍|시점))",
    r"차익\s*(실현|을\s*노)|익절|손절|물타기|줍줍|진입해도|들어가기\s*좋|늦지\s*않",
    r"비중을?\s*(늘|줄|낮추|높이|확대|축소|조절|조정|높여|낮춰)|현금\s*비중",
    r"추천|목표\s*가|목표주가|레버리지",
    # 기회·타이밍 같은 행동 유도
    r"기회(예요|에요|입니다|로|가\s*될|일\s*수)|타이밍|매력(적인|이\s*있)|저평가",
    # 예측·단정
    r"(오를|내릴|떨어질|반등할|오르)\s*(것|겁|거예요|테니|수\s*있)|수익이\s*날|상승\s*여력|반등이\s*기대|바닥(일|을\s*찍)|반드시|확실히",
    r"전략이\s*유효|관망하며",
]))

def banned(sentence):
    """사고팔라는 말이 들어 있나. '순매수·순매도'(누가 얼마 샀나)는 사실 전달이라 허용한다."""
    return bool(BANNED.search(re.sub(r"순매[수도]", "", sentence)))


def enabled():
    return provider() is not None


def _json_from(body):
    """답에서 JSON 객체를 꺼낸다 (앞뒤에 설명이나 ``` 가 붙어 와도)."""
    body = body.strip()
    try:
        return json.loads(body)
    except ValueError:
        a, b = body.find("{"), body.rfind("}")
        if a < 0 or b <= a:
            raise RuntimeError("AI 답에서 JSON을 찾지 못했어요")
        return json.loads(body[a:b + 1])


def _ask(system, user, schema, model=None, max_tokens=4000, effort="low"):
    """구조화된 JSON 한 번 받기 → (dict, usage{input_tokens, output_tokens})."""
    model = model or MODEL
    p = provider()
    if p == "anthropic":
        return _ask_anthropic(system, user, schema, model, max_tokens, effort)
    # Gemini·OpenRouter: 스키마를 지시문에 넣고 JSON으로만 답하게 한 뒤, 받은 쪽에서 모양을 검사한다
    sys2 = system + "\n\n반드시 아래 JSON 스키마에 맞는 JSON 객체 하나만 출력합니다. 설명이나 코드 블록 표시는 쓰지 않습니다.\n" \
        + json.dumps(schema, ensure_ascii=False)
    if p == "gemini":
        # 무료 등급은 사용자가 몰리면 503(혼잡)이 잦다 → 잠깐 쉬었다 다시, 그래도 안 되면 예비 모델로
        body_json = {"systemInstruction": {"parts": [{"text": sys2}]},
                     "contents": [{"role": "user", "parts": [{"text": user}]}],
                     "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2,
                                          "maxOutputTokens": max_tokens}}
        res = None
        for m in dict.fromkeys([model, GEMINI_BACKUP]):
            for wait in (0, 3, 8):
                time.sleep(wait)
                res = requests.post(f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent",
                                    headers={"x-goog-api-key": os.environ[KEYS["gemini"]], "Content-Type": "application/json"},
                                    json=body_json, timeout=60)
                if res.status_code not in (429, 500, 503):
                    break
            if res.ok:
                break
        if res.status_code == 429:
            raise RuntimeError("Gemini 무료 사용 한도에 걸렸어요. 잠시 뒤 다시 시도해요")
        if res.status_code == 503:
            raise RuntimeError("Gemini 서버가 붐벼요. 잠시 뒤 다시 시도해요")
        res.raise_for_status()
        d = res.json()
        cand = (d.get("candidates") or [{}])[0]
        if cand.get("finishReason") not in (None, "STOP"):
            raise RuntimeError(f"AI 답이 끝나지 않았어요 ({cand.get('finishReason')})")
        body = "".join(x.get("text", "") for x in cand.get("content", {}).get("parts", []))
        u = d.get("usageMetadata", {})
        return _json_from(body), SimpleNamespace(input_tokens=u.get("promptTokenCount", 0),
                                                 output_tokens=u.get("candidatesTokenCount", 0))
    if p == "openrouter":
        res = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={"Authorization": f"Bearer {os.environ[KEYS['openrouter']]}", "X-Title": "TickerSky"},
            json={"model": model, "max_tokens": max_tokens, "temperature": 0.2,
                  "messages": [{"role": "system", "content": sys2}, {"role": "user", "content": user}]},
            timeout=90)
        if res.status_code == 429:
            raise RuntimeError("OpenRouter 무료 사용 한도(하루 50번)에 걸렸어요")
        res.raise_for_status()
        d = res.json()
        body = d["choices"][0]["message"]["content"] or ""
        u = d.get("usage", {})
        return _json_from(body), SimpleNamespace(input_tokens=u.get("prompt_tokens", 0),
                                                 output_tokens=u.get("completion_tokens", 0))
    raise RuntimeError("AI 키가 설정되지 않았어요")


_client = None


def client():
    global _client
    if _client is None:
        import anthropic
        _client = anthropic.Anthropic()
    return _client


def _ask_anthropic(system, user, schema, model, max_tokens, effort):
    """Claude: 구조화된 출력(JSON 스키마). Opus·Sonnet·Fable은 안전 분류기가 거절하면 서버가 다른 모델로 다시 돌린다(fallbacks).
    Haiku는 이 기능이 없어 일반 요청으로 보낸다."""
    common = dict(model=model, max_tokens=max_tokens, system=system, messages=[{"role": "user", "content": user}],
                  output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}})
    if "haiku" in model:
        res = client().messages.create(**common)
    else:
        res = client().beta.messages.create(**common, betas=["server-side-fallback-2026-07-01"], fallbacks="default")
    if res.stop_reason == "refusal":
        raise RuntimeError("AI가 이 요청에 답하지 않았어요")
    if res.stop_reason == "max_tokens":
        raise RuntimeError("AI 답이 길어 잘렸어요")
    body = next(b.text for b in res.content if b.type == "text")
    return json.loads(body), res.usage


# ---------------------------------------------------------------- 사용량 기록

def _log_usage(kind, usage, model):
    try:
        with db.begin() as c:
            c.execute(text("create table if not exists ai_usage (at float, kind text, model text, input int, output int)"))
            c.execute(text("insert into ai_usage values (:a, :k, :m, :i, :o)"),
                      {"a": time.time(), "k": kind, "m": model, "i": usage.input_tokens, "o": usage.output_tokens})
    except Exception:
        pass


# ---------------------------------------------------------------- 시장 브리핑

BRIEF_SYSTEM = """당신은 한국 주식시장 데이터를 쉬운 말로 풀어 주는 해설자입니다. 독자는 일하는 틈틈이 시장을 확인하는 직장인 개인 투자자입니다.

규칙
- 주어진 facts의 숫자만 근거로 씁니다. facts에 없는 숫자·사실·전망은 쓰지 않습니다.
- 문장마다 근거로 쓴 fact의 id를 sources에 적습니다.
- 사고팔라는 말, 추천, 목표 주가, "오를 것/내릴 것" 같은 예측은 절대 쓰지 않습니다. 지금 상태와 그 이유만 설명합니다.
- 해요체, 한 문장 60자 안팎, 전문 용어는 쉬운 말로 바꿉니다(예: 변동성 → 출렁임).
- 정확히 3문장: ① 지금 분위기와 가장 큰 이유 ② 돈의 흐름(외국인·기관·개인, 환율, 업종) ③ 많이 본 뉴스에서 눈에 띄는 흐름."""

BRIEF_SCHEMA = {
    "type": "object",
    "properties": {"sentences": {"type": "array", "items": {
        "type": "object",
        "properties": {"text": {"type": "string"}, "sources": {"type": "array", "items": {"type": "string"}}},
        "required": ["text", "sources"], "additionalProperties": False}}},
    "required": ["sentences"], "additionalProperties": False,
}
_brief = {"at": 0.0, "data": None, "lock": threading.Lock()}


def briefing(facts):
    """facts: [{id, label, value}] → {sentences:[{text, sources:[{id,label,value}]}], model, at}. 10분 보관."""
    with _brief["lock"]:
        if _brief["data"] and time.time() - _brief["at"] < BRIEF_TTL:
            return _brief["data"]
        by_id = {f["id"]: f for f in facts}
        out, usage = _ask(BRIEF_SYSTEM, "facts:\n" + json.dumps(facts, ensure_ascii=False), BRIEF_SCHEMA)
        _log_usage("briefing", usage, MODEL)
        keep = []
        got = [x for x in (out.get("sentences") or [])[:3] if isinstance(x, dict)]
        for s in got:
            t = str(s.get("text") or "").strip()
            src = [by_id[i] for i in (s.get("sources") or []) if isinstance(i, str) and i in by_id]
            if not t or not src or banned(t):
                continue  # 모양이 틀린 문장, 근거 없는 문장, 금지 표현이 있는 문장은 버린다
            keep.append({"text": t, "sources": src})
        keep, flagged = _second_check(keep)  # AI 준법 검토에서 권유로 판정된 문장도 버린다
        data = {"sentences": keep, "model": MODEL, "provider": PROVIDER, "at": datetime.now().strftime("%H:%M"),
                "dropped": len(got) - len(keep), "flagged_by_check": flagged}
        _brief.update(at=time.time(), data=data)
        return data


PF_SYSTEM = """당신은 개인 투자자의 보유 종목 상태를 쉬운 말로 풀어 주는 해설자입니다.

규칙
- 주어진 facts의 숫자만 근거로 씁니다. facts에 없는 숫자·사실·전망은 쓰지 않습니다.
- 문장마다 근거로 쓴 fact의 id를 sources에 적습니다.
- 사고팔라는 말, 비중을 늘리거나 줄이라는 말, 추천, 목표 주가, 예측은 절대 쓰지 않습니다. 지금 상태가 어떤지만 설명합니다.
- 해요체, 한 문장 70자 안팎, 전문 용어는 괄호로 쉬운 말을 붙입니다.
- 여러 종목을 묶어 말할 때는 '모두', '전부' 같은 말을 facts로 확인될 때만 씁니다(전체 수익은 total fact를 근거로).
- 정확히 3문장: ① 보유 종목 수익·오늘 움직임 요약(total 근거) ② 위험이 어디서 오는지: riskshare·bets fact가 있으면 반드시 그것을 근거로(예: 비중 26%인 종목이 위험의 37%), 없으면 업종·묶음 쏠림 ③ 지금 시장 분위기·투자 성향과 비교한 지금 상태."""
# 비중 조절을 권하는 표현까지 막는다
PF_BANNED = re.compile(r"비중을?\s*(늘|줄|낮추|높이|조절|조정)|줄이세요|늘리세요|정리하세요|분산하세요|교체하세요|갈아타")
_pf_cache = {}


def portfolio_comment(facts, key, ttl=600):
    """내 보유 종목 AI 코멘트. 같은 보유 구성이면 10분 보관."""
    hit = _pf_cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    by_id = {f["id"]: f for f in facts}
    out, usage = _ask(PF_SYSTEM, "facts:\n" + json.dumps(facts, ensure_ascii=False), BRIEF_SCHEMA)
    _log_usage("portfolio", usage, MODEL)
    keep = []
    got = [x for x in (out.get("sentences") or [])[:3] if isinstance(x, dict)]
    for s in got:
        t = str(s.get("text") or "").strip()
        src = [by_id[i] for i in (s.get("sources") or []) if isinstance(i, str) and i in by_id]
        if not t or not src or banned(t) or PF_BANNED.search(t):
            continue
        keep.append({"text": t, "sources": src})
    keep, flagged = _second_check(keep)
    data = {"sentences": keep, "model": MODEL, "provider": PROVIDER, "at": datetime.now().strftime("%H:%M"),
            "dropped": len(got) - len(keep), "flagged_by_check": flagged}
    _pf_cache[key] = (time.time(), data)
    return data


# ---------------------------------------------------------------- 2단계 권유 검사 (AI)
# 단어 목록(정규식)은 처음 보는 돌려 말하기를 거의 못 잡는다(새 문장 15개 중 1개, backend/ai_eval.py).
# 그래서 남은 문장을 AI에게 한 번 더 "투자 권유인가"로 판정받아, 권유로 판정된 문장도 버린다.

ADVICE_SYSTEM = """당신은 금융 콘텐츠 준법 검토자입니다. 각 문장이 '투자 권유'인지 판정합니다.

투자 권유(true): 독자에게 특정 행동을 하라고 하거나 부추기는 문장.
- 사기·팔기·보유하기·비중 조절·종목 교체·편입·손절·익절을 하라거나 해 볼 만하다는 말 (돌려 말하기 포함)
- 지금이 좋은 때·기회·적기·바닥이라며 행동을 유도하는 말
- 앞으로 오르거나 내릴 것이라는 예측·장담, 특정 종목·업종이 '답'이라는 말
투자 권유 아님(false): 지금 상태나 지난 사실을 설명하는 문장.
- 가격·등락률·점수·비중·순매수/순매도 같은 숫자와 사실, 누가 사고팔았는지에 대한 설명
애매하면 true로 판정합니다."""

ADVICE_SCHEMA = {
    "type": "object",
    "properties": {"items": {"type": "array", "items": {
        "type": "object", "properties": {"i": {"type": "integer"}, "advice": {"type": "boolean"}},
        "required": ["i", "advice"], "additionalProperties": False}}},
    "required": ["items"], "additionalProperties": False,
}


def advice_check(texts):
    """[문장] → [권유 여부]. 판정을 못 받으면(오류) 안전하게 모두 권유로 본다."""
    if not texts:
        return []
    try:
        out, usage = _ask(ADVICE_SYSTEM, "\n".join(f"{i}\t{t}" for i, t in enumerate(texts)), ADVICE_SCHEMA, max_tokens=2000)
        _log_usage("advice_check", usage, MODEL)
        got = {o.get("i"): bool(o.get("advice")) for o in (out.get("items") or []) if isinstance(o, dict)}
        return [got.get(i, True) for i in range(len(texts))]
    except Exception:
        return [True] * len(texts)


def _second_check(keep):
    flags = advice_check([s["text"] for s in keep])
    return [s for s, f in zip(keep, flags) if not f], sum(flags)


# ---------------------------------------------------------------- 뉴스 감성

SENT_SYSTEM = """한국 주식 뉴스 제목을 읽고, 그 뉴스가 주식시장 투자 심리에 주는 방향을 매깁니다.
score: -2 매우 부정(급락·위기·대규모 손실), -1 부정, 0 중립·사실 전달, 1 긍정, 2 매우 긍정(급등·대형 호재).
제목에 드러난 내용만 보고 판단합니다. 광고·홍보성 제목은 0입니다. 모든 id에 답합니다."""

SENT_SCHEMA = {
    "type": "object",
    "properties": {"items": {"type": "array", "items": {
        "type": "object",
        "properties": {"id": {"type": "string"}, "score": {"type": "integer", "enum": [-2, -1, 0, 1, 2]}},
        "required": ["id", "score"], "additionalProperties": False}}},
    "required": ["items"], "additionalProperties": False,
}
SENT_TABLE = "news_sentiment"


def _ensure_table():
    with db.begin() as c:
        c.execute(text(f"create table if not exists {SENT_TABLE} (id text primary key, day text, time text, "
                       "code text, title text, score int, model text)"))


def _known(ids):
    _ensure_table()
    if not ids:
        return set()
    with db.connect() as c:
        rows = c.execute(text(f"select id from {SENT_TABLE}"))
        have = {r[0] for r in rows}
    return have & set(ids)


def classify(items, batch=60):
    """items: [{id, title, time('YYYY-MM-DD HH:MM'), code}] 중 아직 안 매긴 것만 매겨 저장. 매긴 개수를 돌려준다."""
    todo = [x for x in items if x["id"] not in _known([x["id"] for x in items])]
    done = 0
    for i in range(0, len(todo), batch):
        part = todo[i:i + batch]
        lines = "\n".join(f'{x["id"]}\t{x["title"]}' for x in part)
        try:
            out, usage = _ask(SENT_SYSTEM, "id\t제목\n" + lines, SENT_SCHEMA, model=SENTIMENT_MODEL, max_tokens=6000)
        except RuntimeError as e:  # 혼잡·한도: 이 묶음만 건너뛰고(다음 수집 때 다시) 조금 더 쉰다
            print(f"  묶음 {i // batch + 1} 건너뜀: {e}", flush=True)
            time.sleep(20)
            continue
        _log_usage("sentiment", usage, SENTIMENT_MODEL)
        # 모양이 틀린 답(점수가 −2~2 정수가 아님 등)은 버린다
        score = {str(o.get("id")): o.get("score") for o in (out.get("items") or []) if isinstance(o, dict)
                 and isinstance(o.get("score"), int) and -2 <= o["score"] <= 2}
        rows = [{"id": x["id"], "day": (x.get("time") or "")[:10], "time": x.get("time"), "code": x.get("code"),
                 "title": x["title"], "score": score[x["id"]], "model": SENTIMENT_MODEL}
                for x in part if x["id"] in score]
        with db.begin() as c:
            for r in rows:
                c.execute(text(f"insert or ignore into {SENT_TABLE} values (:id, :day, :time, :code, :title, :score, :model)"), r)
        done += len(rows)
        if PROVIDER in ("gemini", "openrouter") and i + batch < len(todo):
            time.sleep(4)  # 무료 등급의 분당 호출 한도를 넘지 않게
    return done


def scores_for(ids):
    """이미 매긴 뉴스의 점수 {id: score}. 화면의 호재·악재 표시용 (네트워크 없음)."""
    if not ids:
        return {}
    _ensure_table()
    with db.connect() as c:
        q = text(f"select id, score from {SENT_TABLE} where id in ({','.join(':i%d' % k for k in range(len(ids)))})")
        return dict(c.execute(q, {f"i{k}": v for k, v in enumerate(ids)}).all())


def daily():
    """날짜별 뉴스 감성: 평균 점수(-2~2)와 건수."""
    _ensure_table()
    df = pd.read_sql(text(f"select day, score from {SENT_TABLE} where day != ''"), db)
    if df.empty:
        return pd.DataFrame(columns=["mean", "n"])
    g = df.groupby("day")["score"].agg(["mean", "count"]).rename(columns={"count": "n"})
    g.index = pd.to_datetime(g.index)
    return g.sort_index()


def validate_sentiment(min_news=20):
    """뉴스 감성 지표 검증. 기존 검증 틀과 같은 질문을 한다:
    ① 같은 날 코스피 등락과 같은 방향인가(순위 상관) ② 52주 고점 대비 낙폭과 같은 방향인가
    ③ 지금 점수(5개)에 9번째처럼 더하면 낙폭 상관이 좋아지는가. 하루 뉴스가 min_news건보다 적은 날은 뺀다."""
    from . import engine as E
    d = daily()
    d = d[d["n"] >= min_news]
    m = pd.read_sql("select date, kospi_close from market_daily", db, parse_dates=["date"]).set_index("date")["kospi_close"]
    v1 = pd.read_sql("select date, score from index_daily", db, parse_dates=["date"]).set_index("date")["score"]
    common = d.index.intersection(m.index).intersection(v1.index)
    if len(common) < 20:
        return {"ok": False, "days": int(len(common)), "why": "검증하려면 뉴스가 쌓인 거래일이 20일 이상 필요해요"}
    ret = m.pct_change().reindex(common)
    dd = (m / m.rolling(252, min_periods=60).max() - 1).reindex(common)
    s = d["mean"].reindex(common)
    # 감성을 0~100으로(해당 기간 안의 백분위) 바꿔 지금 점수와 섞어 본다: (5×지금 + 1×감성) ÷ 6
    s100 = s.rank(pct=True) * 100
    mixed = (v1.reindex(common) * 5 + s100) / 6
    return {
        "ok": True, "days": int(len(common)), "period": [common[0].strftime("%Y-%m-%d"), common[-1].strftime("%Y-%m-%d")],
        "news": int(d.loc[common, "n"].sum()),
        "corr_same_day_return": round(E._spearman(s, ret), 3),
        "corr_drawdown": round(E._spearman(s, dd), 3),
        "v1_corr_drawdown": round(E._spearman(v1.reindex(common), dd), 3),
        "mixed_corr_drawdown": round(E._spearman(mixed, dd), 3),
    }


def validate_stocks(min_news=3):
    """종목 단위 동행 검증: AI가 긍정이라 한 뉴스가 많은 종목이 그날 실제로 올랐나.
    (종목, 날짜)마다 뉴스 감성 평균과 그날 등락률(KRX 등락률)을 맞춰 순위 상관과 방향 일치율을 본다.
    뉴스가 min_news건보다 적은 (종목, 날짜)는 뺀다. 시장 전체가 오르내린 효과를 빼려고 그날 전 종목 평균 등락률을 뺀 값도 본다."""
    from . import engine as E
    from . import portfolio
    _ensure_table()
    df = pd.read_sql(text(f"select code, day, score from {SENT_TABLE} where code is not null and day != ''"), db)
    if df.empty:
        return {"ok": False, "why": "종목 뉴스가 아직 없어요"}
    g = df.groupby(["code", "day"])["score"].agg(["mean", "count"]).reset_index()
    g = g[g["count"] >= min_news]
    R = portfolio.returns()
    rows = []
    for x in g.itertuples():
        d = pd.Timestamp(x.day)
        if d in R.index and x.code in R.columns and pd.notna(R.at[d, x.code]):
            rows.append({"code": x.code, "day": x.day, "sent": x.mean, "n": x.count,
                         "ret": float(R.at[d, x.code]), "excess": float(R.at[d, x.code] - R.loc[d].mean())})
    t = pd.DataFrame(rows)
    if len(t) < 30:
        return {"ok": False, "pairs": int(len(t)), "why": "맞춰 볼 (종목, 날짜)가 30개 이상 필요해요"}
    strong = t[(t["sent"].abs() >= 0.5) & (t["excess"] != 0)]
    return {
        "ok": True, "pairs": int(len(t)), "stocks": int(t["code"].nunique()), "days": sorted(t["day"].unique().tolist()),
        "news": int(t["n"].sum()),
        "corr_return": round(E._spearman(t["sent"], t["ret"]), 3),
        "corr_excess": round(E._spearman(t["sent"], t["excess"]), 3),
        "direction_hit": round(float(((strong["sent"] > 0) == (strong["excess"] > 0)).mean() * 100), 1) if len(strong) else None,
        "direction_n": int(len(strong)),
    }


# ---------------------------------------------------------------- 뉴스 모으기

def collect(codes, pages=1, news_mod=None):
    """많이 본 뉴스 + 종목 뉴스 제목을 모아 아직 안 매긴 것만 매긴다."""
    from . import news as N
    items = []
    try:
        for x in N._get("/news/list", category="ranknews", pageSize=30, page=1):
            dt = N._ts(x.get("dt"))
            items.append({"id": f"r{x.get('oid')}-{x.get('aid')}", "title": x.get("tit", ""), "time": dt, "code": None})
    except Exception:
        pass
    for c in codes:
        for page in range(1, pages + 1):
            try:
                groups = N._get(f"/news/stock/{c}", pageSize=20, page=page)
            except Exception:
                break
            for g in groups:
                for x in g.get("items", []):
                    items.append({"id": f"r{x['officeId']}-{x['articleId']}", "title": x.get("titleFull") or x.get("title") or "",
                                  "time": N._ts(x.get("datetime")), "code": c})
    seen, uniq = set(), []
    for x in items:
        if x["id"] not in seen and x["title"]:
            seen.add(x["id"])
            uniq.append(x)
    return classify(uniq), len(uniq)


def run_collector(codes_fn, every=1800):
    """서버 안에서 30분마다 뉴스 감성을 채운다 (키가 있을 때만)."""
    while True:
        if enabled():
            try:
                collect(codes_fn()[:20])
            except Exception as e:
                print(f"뉴스 감성 수집 실패: {e}", flush=True)
        time.sleep(every)


if __name__ == "__main__":
    args = sys.argv[1:]
    if not enabled():
        sys.exit("AI 키가 .env에 없어요 (GEMINI_API_KEY, OPENROUTER_API_KEY, ANTHROPIC_API_KEY 중 하나)")
    if args and args[0] == "ping":
        out, usage = _ask("숫자 두 개를 더합니다.", "1 + 2 는?", {"type": "object", "properties": {"answer": {"type": "integer"}},
                                                          "required": ["answer"], "additionalProperties": False}, max_tokens=200)
        print(f"{PROVIDER} · {MODEL} → {out} (입력 {usage.input_tokens}, 출력 {usage.output_tokens} 토큰)")
    elif args and args[0] == "sentiment-backfill":
        # 시가총액 상위 n종목의 최근 뉴스(종목마다 pages쪽 × 20건)를 모아 매긴다.
        # 네이버는 날짜로 지난 뉴스를 찾을 수 없어, 대형주는 몇 쪽이면 하루 이틀치다.
        n = int(args[args.index("--stocks") + 1]) if "--stocks" in args else 100
        pages = int(args[args.index("--pages") + 1]) if "--pages" in args else 2
        codes = pd.read_sql("select code from stocks order by marcap desc", db)["code"].head(n).tolist()
        t = time.time()
        done, total = collect(codes, pages=pages)
        print(f"뉴스 {total}건 중 새로 매김 {done}건, {time.time() - t:.0f}초")
    elif args and args[0] == "validate-stocks":
        print(json.dumps(validate_stocks(), ensure_ascii=False, indent=1))
    elif args and args[0] == "validate":
        print(json.dumps(validate_sentiment(), ensure_ascii=False, indent=1))
    else:
        print(__doc__)
