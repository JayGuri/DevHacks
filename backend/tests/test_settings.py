import os

import pytest

from arfl.settings import Settings


def make(file):
    return Settings(_env_file=None, environment="development", session_secret="", session_secret_file=str(file))


def test_the_development_secret_is_private_and_kept(tmp_path):
    file = tmp_path / "state" / "secret"
    first = make(file).session_secret
    assert len(first) == 64
    file.chmod(0o644)  # as earlier versions left it
    assert make(file).session_secret == first
    if os.name == "posix":
        assert file.stat().st_mode & 0o077 == 0


def test_a_damaged_secret_is_refused(tmp_path):
    file = tmp_path / "secret"
    file.write_text("")
    with pytest.raises(ValueError, match="damaged"):
        make(file)
