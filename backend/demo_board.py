"""시연용 커뮤니티 글 (영상 촬영·체험용). 글·댓글·추천은 모두 데모 봇 회원(users.is_bot=1)이 쓴 것이라
`clear`로 한 번에 지울 수 있다. 공개 전에는 반드시 지운다 (docs/공개전_할일.txt).

    .venv/bin/python -m backend.demo_board seed    # 오늘 뉴스를 반영한 인기글 + 댓글 + 추천
    .venv/bin/python -m backend.demo_board clear   # 봇이 쓴 글·댓글·추천·보유 모두 지우기

원칙: 실존 인물은 뉴스에 나온 공개 사실(복귀 발표 등)을 소재로 한 가벼운 농담까지만. 사생활·비방은 쓰지 않는다.
사고팔라는 권유 글은 쓰지 않는다(개인 소감·질문 위주).
"""
import random
import sys
import time

from sqlalchemy import delete, insert, select, text, update

from .board import comments, post_likes, posts
from .community import holdings, users
from .db import engine as db
from .demo_chat import ensure_bots

# 인스타·페북 느낌의 닉네임 (봇 회원에 붙인다)
NICKS = ["월급루팡_반도체", "주린이탈출기", "존버의신", "단타요정", "출근길차트", "점심시간투자자", "개미왕국", "배당러버",
         "화장실트레이더", "퇴근후복기", "삼전닉스팬", "코스닥탐험가", "5000피가즈아", "차트읽는곰", "커피한잔코스피",
         "지하철투자일기", "야근중주식", "적금보다주식", "분산투자연습생", "뉴스스크랩러", "젠슨팬클럽", "하닉러버",
         "현차오너꿈", "시장날씨예보관", "새벽미장러", "물타기장인", "익절은과학", "손절도실력", "종목토론러", "오늘도개미"]

H = 3600
# (자유=None 또는 종목코드, 제목, 본문, 추천, 조회, 몇 시간 전, 댓글들)
POSTS = [
    (None, "젠슨황 사임하고 GTA6 엔딩 보고 온 거 같은데?ㅋㅋ",
     "복귀 소식 하나에 코스피 +6.5% 실화냐…\n하루 만에 5000선 회복하고, 공매도 쪽은 하루에 16조 날렸다는 기사까지 🤯\n휴가 제대로 다녀오신 듯\n\n#젠슨황 #복귀 #5000피 #오늘장",
     132, 2140, 3.2,
     ["게임 엔딩 보고 오니까 시장도 엔딩 크레딧 올라감ㅋㅋㅋ", "GTA6 진짜 나왔으면 좋겠다…", "오늘 같은 날 현금만 들고 있던 나 🥲",
      "사이드카 걸린 게 엊그제 같은데 롤러코스터네요", "외국인이 7천억 넘게 샀네요 ㄷㄷ", "제목 보고 들어왔다가 웃고 갑니다"]),
    (None, "오늘 장 요약 📈 (인스타 감성으로)",
     "📈 코스피 5,015 (+6.53%)\n📈 코스닥 666 (+4.94%)\n🧑‍💼 외국인 +7,293억 · 기관 +8,970억\n🙋 개인 −2조 195억 … 나만 팔았나 봐요\n☁️ 주식날씨는 아직 '비' 34점\n\n#오늘장마감 #주식날씨 #직장인투자",
     98, 1520, 2.1,
     ["개인 −2조ㅋㅋ 우리가 다 던졌네", "주식날씨는 왜 아직 비예요? 오늘 이렇게 올랐는데", "↑ 반년 흐름(모멘텀)이 아직 약해서 그렇대요. 분위기 이유 탭에 나와요",
      "요약 깔끔하네요 저장해 갑니다", "출근길에 이거 보고 하루 시작해요"]),
    ("005930", "삼전닉스 급등했는데 고점에 물린 분들 계세요?",
     "기사 보니까 '집 한 채에 중형차 3대 날렸다'는 분도 있던데 남 일 같지 않네요…\n오늘 +3% 올라도 평단까지 한참 남았어요 🥲 다들 어떻게 버티세요?",
     76, 980, 4.5,
     ["저도 평단 21만이라 아직 멀었어요", "배당 받으면서 버티는 중입니다", "오늘 올라서 숨은 좀 쉬었네요",
      "물타기 고민하다가 그냥 관망 중", "주주 채팅방 분위기 오늘 좋던데요"]),
    ("000660", "하닉 사장님 자사주 산 다음 날 젠슨 복귀… 타이밍 뭐임",
     "16억어치 자사주 사고 다음 날 바로 호재 ㄷㄷ\n하루 만에 평가익 1억이라는 기사 봤어요\n주주 입장에선 책임경영 보기 좋네요 👍",
     64, 870, 5.0,
     ["타이밍 예술이네요", "임원 매수는 늘 좋은 신호로 보게 돼요", "오늘 차트 휠로 확대해 보니까 장 초반에 갭상승 크게 떴네요",
      "하닉 1,100,000원 시대라니…"]),
    (None, "\"5000피가 바닥\"이라더니 전망 낮추고 바로 회복ㅋㅋ",
     "아침에 증권사 전망 하향 기사 보고 쫄았는데 오후에 바로 5000 회복…\n전망은 참고만 하는 걸로 📝",
     47, 640, 6.0,
     ["전망 바뀌는 속도가 주가보다 빠름", "최악 4000피 시나리오도 있다던데 조심은 해야죠", "그래서 저는 지표만 봐요 ㅎㅎ"]),
    (None, "출근길 지하철에서 시장날씨 확인하는 루틴 🚇☁️",
     "앱 열면 오늘 날씨(비/흐림/맑음)랑 이유가 바로 나와서 좋아요\n회사에선 곁눈질로 지수 띠만 보고, 점심에 주주 채팅 들어가요\n#직장인투자 #출근길루틴",
     55, 720, 7.5,
     ["저도 화장실에서 채팅 칩니다…", "날씨 비유가 직관적이라 좋아요", "점심시간 주주방 진짜 활발함ㅋㅋ", "AI 브리핑 3줄만 읽어도 감 잡혀요"]),
    ("005380", "운송장비 업종 +9.8%로 오늘 1등이네요 🚗",
     "업종 칸 눌러 보니까 현대차·기아 다 빨간불\n어떤 업종이 올랐나 보는 재미가 있네요",
     38, 410, 3.8,
     ["업종 눌러서 종목 보는 기능 좋네요", "현차 오늘 +6% 넘었죠?", "자동차 관세 뉴스 때 맘고생한 거 생각하면…"]),
    (None, "오늘 AI 브리핑 읽어 보신 분? 3줄로 끝나서 편하네요",
     "숫자마다 근거 칩 눌러 보면 어디서 나온 숫자인지 보여줘서 믿음이 감\n사라 팔아라 얘기는 안 하고 상황만 정리해 주는 게 좋아요",
     41, 530, 1.4,
     ["근거 칩 기능 처음 알았어요", "전문가한테 듣는 느낌이라 좋네요", "뉴스 긍정/부정 표시도 꿀팁"]),
]


def _set_nicks(bot_ids):
    with db.begin() as c:
        for uid, nk in zip(bot_ids, NICKS):
            c.execute(update(users).where(users.c.id == uid).values(nickname=nk))


def clear():
    with db.begin() as c:
        bots = [r[0] for r in c.execute(select(users.c.id).where(users.c.is_bot == 1))]
        if not bots:
            return 0
        pids = [r[0] for r in c.execute(select(posts.c.id).where(posts.c.user_id.in_(bots)))]
        c.execute(delete(post_likes).where(post_likes.c.user_id.in_(bots) | post_likes.c.post_id.in_(pids or [-1])))
        c.execute(delete(comments).where(comments.c.user_id.in_(bots) | comments.c.post_id.in_(pids or [-1])))
        n = c.execute(delete(posts).where(posts.c.user_id.in_(bots))).rowcount
        c.execute(delete(holdings).where(holdings.c.user_id.in_(bots)))
    return n


def seed():
    clear()
    bots = ensure_bots()
    _set_nicks(bots[:len(NICKS)])
    named = bots[:len(NICKS)]
    rnd = random.Random(20261124)
    now = time.time()
    with db.begin() as c:
        for code, title, body, likes, views, hours, cmts in POSTS:
            author = rnd.choice(named)
            created = int(now - hours * H)
            pid = c.execute(insert(posts).values(user_id=author, code=code, title=title, body=body, created=created,
                                                 views=views, hidden=0)).inserted_primary_key[0]
            for uid in rnd.sample([b for b in bots if b != author], likes):
                c.execute(insert(post_likes).values(post_id=pid, user_id=uid))
            for k, t in enumerate(cmts):
                cu = rnd.choice([b for b in named if b != author])
                c.execute(insert(comments).values(post_id=pid, user_id=cu, body=t, hidden=0,
                                                  created=created + int((k + 1) * hours * H / (len(cmts) + 2))))
            if code:  # 종목 토론 글쓴이는 주주로 보이게 (데모 보유)
                c.execute(delete(holdings).where(holdings.c.user_id == author, holdings.c.code == code))
                close = c.execute(text("select close from stocks where code = :c"), {"c": code}).scalar() or 10000
                c.execute(insert(holdings).values(user_id=author, code=code, qty=rnd.randint(5, 60),
                                                  avg_price=round(float(close) * rnd.uniform(0.85, 1.1), -2),
                                                  source="manual", updated=int(now)))
    return len(POSTS)


if __name__ == "__main__":
    cmd = (sys.argv[1:] or ["seed"])[0]
    if cmd == "clear":
        print(f"데모 글 {clear()}개를 지웠어요")
    else:
        print(f"데모 글 {seed()}개를 올렸어요 (추천 30개 이상, 댓글 포함)")
