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
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY backend backend
COPY scripts/start.sh start.sh
COPY --from=web /app/dist dist
RUN mkdir -p data
EXPOSE 8000
CMD ["sh", "start.sh"]
