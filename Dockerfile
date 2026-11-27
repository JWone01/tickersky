# TickerSky · 주식날씨 — 화면(React 빌드)과 API(FastAPI)를 컨테이너 하나로
# 1) 화면 빌드
FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY public public
COPY src src
RUN npm run build

# 2) 서버
FROM python:3.12-slim
WORKDIR /app
# MALLOC_ARENA_MAX=2: 스레드마다 메모리 영역을 따로 잡지 않게 해 최대 메모리를 약 60MB 줄인다(무료 512MB 안에 들도록)
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 MALLOC_ARENA_MAX=2
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY backend backend
COPY scripts/start.sh start.sh
COPY --from=web /app/dist dist
# 계산이 끝난 시세·검증 자료(회원 정보 없음)를 미리 넣어, 켜질 때 데이터를 다시 받지 않게 한다.
# 비워 두면(--build-arg SEED_URL=) 처음 켤 때 backend.pipeline으로 새로 받는다(약 2분, KRX 계정 필요한 항목 있음).
ARG SEED_URL=https://github.com/JWone01/tickersky/releases/download/data-20261127/seed.tar.gz
RUN mkdir -p data && if [ -n "$SEED_URL" ]; then python -c "import sys,urllib.request,tarfile,io; tarfile.open(fileobj=io.BytesIO(urllib.request.urlopen(sys.argv[1]).read())).extractall('.', filter='data')" "$SEED_URL"; fi
EXPOSE 8000
CMD ["sh", "start.sh"]
