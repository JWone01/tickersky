"""DB 연결. DATABASE_URL 환경변수로 MySQL을 지정할 수 있고, 없으면 로컬 SQLite 파일을 쓴다.

예) DATABASE_URL=mysql+pymysql://user:pw@localhost:3306/ksentiment
"""
import os
from pathlib import Path

from sqlalchemy import create_engine

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_URL = f"sqlite:///{ROOT / 'data' / 'ksentiment.db'}"

engine = create_engine(os.environ.get("DATABASE_URL", DEFAULT_URL), future=True)
