# MediCore AI service (FastAPI)

Internal service called only by the NestJS API. It never owns hospital records:
it receives the minimum data for one task and returns structured results.
Use synthetic data only until privacy and consent controls exist.

## Run locally (Windows PowerShell)

    python -m venv .venv
    .\.venv\Scripts\python -m pip install -r requirements\development.txt
    .\.venv\Scripts\python -m pytest
    .\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000

Endpoints: `GET /health` (public), `GET /internal/ping` (needs `X-Internal-Key`).
