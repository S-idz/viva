"""The AI service must refuse every call unless the caller presents INTERNAL_TOKEN, and must refuse
everything when no token is configured (fail closed)."""

import pytest
from fastapi import HTTPException

from app import main
from app.config import settings


@pytest.fixture
def token(monkeypatch):
    def set_token(value: str) -> None:
        monkeypatch.setenv("INTERNAL_TOKEN", value)
        settings.cache_clear()

    yield set_token
    settings.cache_clear()


def test_unset_token_refuses_everyone(token):
    token("")
    with pytest.raises(HTTPException) as e:
        main.internal("")
    assert e.value.status_code == 503


def test_wrong_token_is_forbidden(token):
    token("s3cret-value")
    for sent in ["", "s3cret", "s3cret-valuX", "s3cret-value-longer"]:
        with pytest.raises(HTTPException) as e:
            main.internal(sent)
        assert e.value.status_code == 403, sent


def test_right_token_passes(token):
    token("s3cret-value")
    assert main.internal("s3cret-value") is None
