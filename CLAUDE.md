# TickerSky(주식날씨) 작업 규칙

AI 코딩 도구(Claude Code 등)와 사람이 이 저장소에서 일할 때 지키는 규칙입니다. README는 소개·검증 요약·실행 방법만, 자세한 계산 규칙은 `docs/계산규칙.md`에 둡니다.

## 제품 원칙
- **사고팔라는 말은 쓰지 않는다.** 화면 문구, AI 프롬프트, 데모 글 모두. 등급·점수는 "공개 규칙의 상대 순위, 참고 정보"로만 표시한다. 최적 비중처럼 행동을 권하는 숫자는 계산해도 화면에 내지 않는다.
- **점수·검증·위험도·등급은 계산식으로.** AI는 숫자를 쉬운 말로 풀거나 뉴스 문장을 읽는 일에만 쓰고, AI 문장에는 근거(fact id)를 붙인다. 근거 없는 문장·금지 표현은 서버에서 버린다(`backend/ai.py`).
- **화면은 일반 투자자용 쉬운 말.** 전문 용어는 괄호로 풀어 쓰고, 계산 규칙은 `docs/계산규칙.md`에만 둔다.
- **시각 표기는 두 가지만**: 장중 "실시간 HH:MM", 장 끝난 뒤 "MM.DD 마감".
- **검증은 결과를 보기 전에 기준을 정한다.** 기준을 먼저 커밋하고, 결과가 기대와 달라도 기준대로 따르고 README에 그대로 적는다.

## 서버에 부담을 주지 않기
- 개발 서버는 SSH로 쓰는 원격 서버다. 디스크·CPU를 많이 쓰는 작업(전 종목 시세, 검증, 대량 AI 호출)은
  `nohup nice -n 19 ionice -c3 ... > data/xxx.log 2>&1 &`로 뒤에서 돌리고 로그를 조금씩 확인한다.
- 큰 작업은 작은 범위로 먼저 시험한다 (예: `python -m backend.validate_index --test 2025`).
- 큰 원본(`data/krx_daily.db` 530MB)은 연도 단위로만 읽고, 요약·작은 파일(`breadth`, `returns_3y.npz`)을 만들어 쓴다.
- 무료 AI(Gemini)는 혼잡(503)이 잦다. 묶음 사이에 쉬고, 실패한 묶음만 건너뛴다.
- `pkill -f`로 프로세스를 끄지 않는다(자기 셸까지 꺼짐). `ss -ltnp`로 PID를 찾아 끈다.

## 비밀 정보
- `.env`(KRX 계정, AI 키), `data/.chat_secret`, `data/.kis_token.json`은 절대 커밋하거나 출력하지 않는다.
- 사용자에게 키를 채팅에 붙여 넣지 말고 `.env`에 직접 넣도록 안내한다.

## 실행
- 백엔드 `.venv/bin/uvicorn backend.api:app --port 5281`, 화면 `npm run dev` (5280, `/api` 프록시)
- 테스트는 바꾼 파일에 해당하는 것만 (예: `.venv/bin/python -m pytest -q tests/test_portfolio.py`, 네트워크·DB 없이), 린트 `npx oxlint src`, 빌드 `npm run build`, 화면 점검 `npm run smoke`(두 서버가 켜진 상태). 모두 `nice -n 19 ionice -c3 timeout 300`으로, 한 번에 하나씩
- 공용 서버: 시작 전 `uptime`·`free -h`로 부하 확인, load가 CPU 수(16)보다 높으면 멈추고 알린다. 병렬 실행(-n, -j) 금지
- 매일 자동 수집: 평일 16:30 이후 API 서버가 `backend/scheduler.py`로 한 번 돌린다(`AUTO_REFRESH=0`이면 끔)
- CI: `.github/workflows/ci.yml` (커밋마다 테스트·린트·빌드)

## 작업 방식
- 의미 있는 단위로 끝날 때마다 커밋·푸시한다. 커밋 메시지는 한국어로 무엇이 바뀌었는지.
- 화면을 바꾸면 헤드리스 브라우저로 캡처해 확인한다(넓은 화면·노트북·휴대폰).
- 데모 데이터(데모 대화 `backend/demo_chat.py`, 데모 글 `backend/demo_board.py`, 시연 계정)는 촬영용이다. 공개 전 `docs/공개전_할일.txt` 0번대로 지운다.
- 시험 계정은 `zz_`로 시작하게 만들고 끝나면 지운다.
