"""접속지 제한 도우미 테스트 (네트워크·DB 없이)."""
from types import SimpleNamespace

from backend import community as C


def _req(host, fwd=None):
    return SimpleNamespace(client=SimpleNamespace(host=host), headers={"x-forwarded-for": fwd} if fwd else {})


def test_client_ip_ignores_forwarded_header_unless_trusted(monkeypatch):
    monkeypatch.setattr(C, "TRUST_PROXY", False)
    assert C.client_ip(_req("10.0.0.1", "1.2.3.4")) == "10.0.0.1"  # 꾸민 헤더로 제한을 피하지 못하게
    monkeypatch.setattr(C, "TRUST_PROXY", True)
    assert C.client_ip(_req("10.0.0.1", "1.2.3.4, 10.0.0.1")) == "1.2.3.4"
    assert C.client_ip(_req("10.0.0.1")) == "10.0.0.1"


def test_recent_drops_old_entries():
    store = {"ip": [0.0, 50.0, 95.0]}
    assert C._recent(store, "ip", 60, 100.0) == [50.0, 95.0]
    assert store["ip"] == [50.0, 95.0]
    assert C._recent(store, "new", 60, 100.0) == [] and "new" in store


def test_signup_requires_age_and_agreement():
    import pytest
    from fastapi import HTTPException
    base = {"username": "zz_age", "password": "zzpassword1"}
    for extra, msg in [({"agree": True}, "14세"), ({"age14": True}, "동의")]:
        with pytest.raises(HTTPException) as e:
            C.signup(C.Signup(**base, **extra), None, _req("1.1.1.1"))
        assert e.value.status_code == 400 and msg in e.value.detail
