#!/bin/sh
# 배포용 시작 스크립트: DB가 없으면 한 번 만들고(약 2분), 서버 하나로 화면과 API를 함께 보낸다.
set -e
if [ ! -f data/ksentiment.db ]; then
  echo "DB가 없어 데이터를 처음 받습니다 (약 2분)"
  python -m backend.pipeline
fi
exec uvicorn backend.api:app --host 0.0.0.0 --port "${PORT:-8000}"
