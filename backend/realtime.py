"""실시간 시세 공급원.

- 기본: 네이버 금융 (키 없이 동작, 비공식 경로 — 공개·상업 배포 전 정식 시세 계약으로 바꿔야 함)
- .env에 KIS_APP_KEY, KIS_APP_SECRET이 있으면 종목 현재가와 1분봉은 한국투자증권 Open API를 쓰고,
  실패하면 네이버로 넘어간다. 지수는 두 경우 모두 네이버.
"""
import json
import os
import threading
import time
from datetime import datetime, timedelta

import requests

from .db import ROOT
from .env import load_env

load_env()  # KIS 키를 읽기 전에 .env를 불러온다

UA = {"User-Agent": "Mozilla/5.0 (K-Sentiment learning project)"}
NAVER_POLL = "https://polling.finance.naver.com/api/realtime/domestic"
NAVER_CHART = "https://api.stock.naver.com/chart/domestic"
KIS_BASE = "https://openapi.koreainvestment.com:9443"


def _f(x):
    """'1,234' · '-92.57' · None → float"""
    if x in (None, ""):
        return None
    try:
        return float(str(x).replace(",", ""))
    except ValueError:
        return None


# ---------------------------------------------------------------- 네이버

def naver_quotes(codes, kind="stock"):
    """여러 종목(또는 지수)의 현재가를 한 번에. {code: quote}"""
    if not codes:
        return {}
    url = f"{NAVER_POLL}/{kind}/{','.join(codes)}"
    res = requests.get(url, headers=UA, timeout=5)
    res.raise_for_status()
    out = {}
    for d in res.json().get("datas", []):
        out[d["itemCode"]] = {
            "code": d["itemCode"],
            "name": d.get("stockName"),
            "price": _f(d.get("closePriceRaw") or d.get("closePrice")),
            "change": _f(d.get("compareToPreviousClosePriceRaw") or d.get("compareToPreviousClosePrice")),
            "change_pct": _f(d.get("fluctuationsRatioRaw") or d.get("fluctuationsRatio")),
            "open": _f(d.get("openPriceRaw") or d.get("openPrice")),
            "high": _f(d.get("highPriceRaw") or d.get("highPrice")),
            "low": _f(d.get("lowPriceRaw") or d.get("lowPrice")),
            "volume": _f(d.get("accumulatedTradingVolumeRaw")),
            "amount": _f(d.get("accumulatedTradingValueRaw")),
            "marcap": _f(d.get("marketValueFullRaw")),
            "status": d.get("marketStatus"),  # OPEN · CLOSE · PREOPEN 등
            "traded_at": d.get("localTradedAt"),
            "source": "naver",
        }
    return out


def naver_minutes(code, day, kind="item", start=None):
    """start(YYYYMMDD, 기본 day)부터 day까지의 1분봉. [{d, t, o, h, l, c, v}]"""
    url = f"{NAVER_CHART}/{kind}/{code}/minute"
    res = requests.get(url, params={"startDateTime": f"{start or day}0900", "endDateTime": f"{day}1530"},
                       headers=UA, timeout=10)
    res.raise_for_status()
    bars = []
    for b in res.json() or []:
        t = b["localDateTime"]
        bars.append({"d": f"{t[:4]}-{t[4:6]}-{t[6:8]}", "t": f"{t[8:10]}:{t[10:12]}", "o": b["openPrice"],
                     "h": b["highPrice"], "l": b["lowPrice"], "c": b["currentPrice"],
                     "v": b.get("accumulatedTradingVolume") or 0})
    return bars


# ---------------------------------------------------------------- 한국투자증권 Open API

class KIS:
    """앱키 하나로 쓰는 한국투자증권 클라이언트. 토큰은 하루 유효하고 발급 횟수 제한이 있어 파일에 보관한다."""

    def __init__(self, app_key, app_secret, token_file=None):
        self.key, self.secret = app_key, app_secret
        self.token_file = token_file
        self.token, self.expires = None, 0.0
        self.lock = threading.Lock()

    def _token(self):
        with self.lock:
            if self.token and time.time() < self.expires - 600:
                return self.token
            if self.token_file and self.token_file.exists():
                saved = json.loads(self.token_file.read_text())
                if saved.get("key") == self.key[:6] and time.time() < saved["expires"] - 600:
                    self.token, self.expires = saved["token"], saved["expires"]
                    return self.token
            res = requests.post(f"{KIS_BASE}/oauth2/tokenP", timeout=8, json={
                "grant_type": "client_credentials", "appkey": self.key, "appsecret": self.secret})
            res.raise_for_status()
            d = res.json()
            self.token = d["access_token"]
            self.expires = time.time() + int(d.get("expires_in", 86400))
            if self.token_file:
                self.token_file.write_text(json.dumps(
                    {"key": self.key[:6], "token": self.token, "expires": self.expires}))
            return self.token

    def get(self, path, tr_id, params):
        headers = {"authorization": f"Bearer {self._token()}", "appkey": self.key,
                   "appsecret": self.secret, "tr_id": tr_id, "custtype": "P"}
        res = requests.get(f"{KIS_BASE}{path}", headers=headers, params=params, timeout=8)
        res.raise_for_status()
        d = res.json()
        if d.get("rt_cd") not in (None, "0"):
            raise RuntimeError(d.get("msg1") or "KIS 오류")
        return d

    def quote(self, code):
        o = self.get("/uapi/domestic-stock/v1/quotations/inquire-price", "FHKST01010100",
                     {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code})["output"]
        return {
            "code": code, "name": None, "price": _f(o["stck_prpr"]), "change": _f(o["prdy_vrss"]),
            "change_pct": _f(o["prdy_ctrt"]), "open": _f(o["stck_oprc"]), "high": _f(o["stck_hgpr"]),
            "low": _f(o["stck_lwpr"]), "volume": _f(o["acml_vol"]), "amount": _f(o["acml_tr_pbmn"]),
            "marcap": (_f(o.get("hts_avls")) or 0) * 1e8 or None, "status": None,
            "traded_at": datetime.now().isoformat(timespec="seconds"), "source": "kis",
        }

    def minutes(self, code):
        """오늘 1분봉. 한 번에 30개씩 거꾸로 받는다."""
        bars, hour = {}, "153000"
        for _ in range(14):
            d = self.get("/uapi/domestic-stock/v1/quotations/inquire-time-itemchartprice", "FHKST03010200",
                         {"FID_ETC_CLS_CODE": "", "FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code,
                          "FID_INPUT_HOUR_1": hour, "FID_PW_DATA_INCU_YN": "N"})
            rows = [x for x in d.get("output2", []) if x.get("stck_cntg_hour")]
            if not rows:
                break
            for x in rows:
                h = x["stck_cntg_hour"]
                d = x.get("stck_bsop_date", "")
                bars[h] = {"d": f"{d[:4]}-{d[4:6]}-{d[6:8]}", "t": f"{h[:2]}:{h[2:4]}", "o": _f(x["stck_oprc"]), "h": _f(x["stck_hgpr"]),
                           "l": _f(x["stck_lwpr"]), "c": _f(x["stck_prpr"]), "v": _f(x["cntg_vol"]) or 0}
            first = min(x["stck_cntg_hour"] for x in rows)
            if first <= "090000":
                break
            hour = (datetime.strptime(first, "%H%M%S") - timedelta(minutes=1)).strftime("%H%M%S")
            time.sleep(0.06)  # 초당 호출 제한
        return [bars[k] for k in sorted(bars) if k >= "090000"]

    def holdings(self, account):
        """계좌 잔고. account는 '12345678-01' 형식. [{code, name, qty, avg_price}]"""
        cano, prdt = account.replace(" ", "").split("-")
        out, fk, nk = [], "", ""
        for _ in range(5):
            d = self.get("/uapi/domestic-stock/v1/trading/inquire-balance", "TTTC8434R", {
                "CANO": cano, "ACNT_PRDT_CD": prdt, "AFHR_FLPR_YN": "N", "OFL_YN": "", "INQR_DVSN": "02",
                "UNPR_DVSN": "01", "FUND_STTL_ICLD_YN": "N", "FNCG_AMT_AUTO_RDPT_YN": "N", "PRCS_DVSN": "00",
                "CTX_AREA_FK100": fk, "CTX_AREA_NK100": nk})
            for x in d.get("output1", []):
                qty = int(_f(x.get("hldg_qty")) or 0)
                if qty > 0:
                    out.append({"code": x["pdno"], "name": x.get("prdt_name"), "qty": qty,
                                "avg_price": _f(x.get("pchs_avg_pric"))})
            fk, nk = d.get("ctx_area_fk100", "").strip(), d.get("ctx_area_nk100", "").strip()
            if not nk:
                break
        return out


_kis = None
if os.environ.get("KIS_APP_KEY") and os.environ.get("KIS_APP_SECRET"):
    _kis = KIS(os.environ["KIS_APP_KEY"], os.environ["KIS_APP_SECRET"], ROOT / "data" / ".kis_token.json")


def source_name():
    return "한국투자증권" if _kis else "네이버 금융"


# ---------------------------------------------------------------- 공용 함수 (공급원 자동 선택)

def quotes(codes):
    if _kis:
        out = {}
        for c in codes:
            try:
                out[c] = _kis.quote(c)
            except Exception:
                pass
        missing = [c for c in codes if c not in out]
        if missing:
            out.update(naver_quotes(missing))
        return out
    return naver_quotes(codes)


def index_quotes():
    return naver_quotes(["KOSPI", "KOSDAQ"], kind="index")


def minutes(code, day, start=None):
    """start~day의 1분봉. 오늘 몫은 한투 키가 있으면 한투, 나머지는 네이버."""
    bars = naver_minutes(code, day, start=start)
    if _kis and day == datetime.now().strftime("%Y%m%d"):
        try:
            today = _kis.minutes(code)
            if today:
                d = today[0]["d"]
                return [b for b in bars if b["d"] != d] + today, "kis"
        except Exception:
            pass
    return bars, "naver"
