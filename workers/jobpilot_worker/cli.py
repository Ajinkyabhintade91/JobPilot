"""Typer mirror of the HTTP task surface, for manual/dev runs:
    uv run python -m jobpilot_worker.cli task smoke
    uv run python -m jobpilot_worker.cli notify-test
    uv run python -m jobpilot_worker.cli email-preview    # dry run, writes nothing
"""
import json

import typer

app = typer.Typer(no_args_is_help=True)


@app.command()
def task(name: str) -> None:
    from .api import TASKS

    fn = TASKS.get(name)
    if fn is None:
        raise typer.BadParameter(f"unknown task '{name}'; have {sorted(TASKS)}")
    typer.echo(json.dumps(fn(), indent=2, default=str))  # type: ignore[operator]


@app.command()
def notify_test() -> None:
    from . import notify

    typer.echo(json.dumps(notify.send_telegram("JobPilot CLI test ✅"), indent=2))


@app.command()
def probe_ats(candidates_csv: str, out_csv: str) -> None:
    from .registry.probe import probe_companies

    typer.echo(json.dumps(probe_companies(candidates_csv, out_csv), indent=2))


@app.command()
def extract_profile(
    cv_path: str = typer.Argument(None, help="Local CV file; omit to use the uploaded master CV"),
    force: bool = typer.Option(False, help="Rebuild even if the profile already came from the active CV"),
) -> None:
    from .profile import extract_profile as _extract

    typer.echo(json.dumps(_extract(cv_path, force=force), indent=2, default=str))


@app.command()
def email_preview(
    limit: int = typer.Option(20, help="How many of the newest emails in the label to show"),
    use_llm: bool = typer.Option(False, help="Ask the local model about emails the rules can't call"),
) -> None:
    """Show what email intake would do with the label's newest emails."""
    from .email_intake.intake import preview_email

    typer.echo(json.dumps(preview_email(limit, use_llm), indent=2, default=str, ensure_ascii=False))


@app.command()
def load_companies(csv_path: str) -> None:
    from .registry.loader import load_companies as _load

    typer.echo(json.dumps(_load(csv_path), indent=2))


if __name__ == "__main__":
    app()
