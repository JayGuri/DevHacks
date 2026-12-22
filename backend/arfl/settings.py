import secrets

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from environment variables or backend/.env. See .env.example."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"  # "production" turns on secure cookies and strict checks
    database_url: str = "sqlite:///./arfl.db"
    session_secret: str = ""
    session_hours: int = 24 * 7
    max_active_runs: int = 2  # training is CPU-bound; further runs wait in a queue
    # The header in which a trusted proxy puts the real client address, for rate limits. Leave it
    # empty without one: a client could set the header itself and dodge the limits.
    client_ip_header: str = ""
    static_dir: str = "../frontend/dist"

    @model_validator(mode="after")
    def check(self):
        if self.production and len(self.session_secret) < 32:
            raise ValueError("SESSION_SECRET must be set to at least 32 characters in production")
        self.session_secret = self.session_secret or secrets.token_hex(32)
        # Hosts hand out postgres:// URLs; SQLAlchemy needs the driver named.
        for prefix in ("postgres://", "postgresql://"):
            if self.database_url.startswith(prefix):
                self.database_url = "postgresql+psycopg://" + self.database_url[len(prefix) :]
        return self

    @property
    def production(self) -> bool:
        return self.environment == "production"


settings = Settings()
