from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql://postgres:postgres@localhost:5432/postgres"
    jobpilot_user_id: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    litellm_base_url: str = "http://litellm:4000"
    litellm_master_key: str = ""
    embedding_dim: int = 1024
    # storage access (CV download) - service key stays server-side only
    supabase_url: str = "http://kong:8000"
    service_role_key: str = ""
    # polite crawling — set USER_AGENT in .env to add a contact address
    user_agent: str = "JobPilot/0.1 (personal job search)"
    request_timeout_s: float = 20.0
    inter_company_delay_s: float = 0.75
    # comma-separated dashboard origin(s) allowed to call this API directly.
    # dev default covers the local Vite server; a VPS deploy must set this to
    # the real dashboard origin(s), e.g. "https://app.example.com"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # Apify sourcing (sources/apify_source.py). The token stays worker-side.
    apify_token: str = ""
    apify_base_url: str = "https://api.apify.com"
    # hard ceilings per nightly run, whatever the dashboard config says
    apify_max_runs: int = 12
    apify_run_timeout_s: int = 900
    # JobSpy scrapes Indeed/LinkedIn directly; from a datacenter IP (a VPS) it
    # mostly gets blocked, so a VPS deploy turns it off and uses Apify instead
    jobspy_enabled: bool = True
    # Email intake (email_intake/). Reads ONE Gmail label over IMAP with an
    # app password; credentials stay worker-side, never in the DB or browser.
    imap_host: str = "imap.gmail.com"
    imap_port: int = 993
    imap_user: str = ""
    imap_password: str = ""
    imap_label: str = "JobPilot"
    email_lookback_days: int = 14
    email_max_per_run: int = 200
    # email snippets are cleared after this many days (subject/sender kept)
    email_snippet_days: int = 90
    # also tell Telegram about interview/assessment/offer/rejection emails
    email_notify: bool = True

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def settings() -> Settings:
    return Settings()
