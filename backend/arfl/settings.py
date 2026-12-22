import os
import secrets
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _local_secret(file: Path) -> str:
    """Read the development secret, creating it on first use. Only its owner may read it."""
    file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        with os.fdopen(os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as new:
            new.write(secrets.token_hex(32))
    except FileExistsError:
        file.chmod(0o600)
    secret = file.read_text().strip()
    if len(secret) < 32:
        raise ValueError(f"{file} is damaged. Delete it and a new one will be made.")
    return secret


class Settings(BaseSettings):
    """Read from environment variables or backend/.env. See .env.example."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"  # "production" turns on secure cookies and strict checks
    database_url: str = "sqlite:///./arfl.db"
    session_secret: str = ""
    session_secret_file: str = "state/session_secret"  # development only: keeps people signed in
    session_hours: int = 24 * 7
    max_active_runs: int = 2  # training is CPU-bound; further runs wait in a queue
    # The header in which a trusted proxy puts the real client address, for rate limits. Leave it
    # empty without one: a client could set the header itself and dodge the limits.
    client_ip_header: str = ""
    # When a second proxy such as Vercel sits in front, it sends this in X-Proxy-Secret. Only then is
    # the visitor's address read from X-Vercel-Forwarded-For.
    proxy_secret: str = ""
    # The address people should use. When set, pages asked for here redirect there; /api still answers.
    public_url: str = ""
    static_dir: str = "../frontend/dist"

    @model_validator(mode="after")
    def check(self):
        if self.production and len(self.session_secret) < 32:
            raise ValueError("SESSION_SECRET must be set to at least 32 characters in production")
        if not self.session_secret:
            self.session_secret = _local_secret(Path(self.session_secret_file))
        # Hosts hand out postgres:// URLs; SQLAlchemy needs the driver named.
        for prefix in ("postgres://", "postgresql://"):
            if self.database_url.startswith(prefix):
                self.database_url = "postgresql+psycopg://" + self.database_url[len(prefix) :]
        return self

    @property
    def production(self) -> bool:
        return self.environment == "production"


settings = Settings()
