"""FireOff FastAPI application entrypoint."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import (
    decisions,
    forecast,
    health,
    incidents,
    mission01,
    model,
    prediction,
    resources,
    routes,
    simulation,
    viirs,
)
from .config import settings
from .logging_config import logger
from .services.ingestion_scheduler import scheduler


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.ensure_dirs()
    scheduler.start()
    logger.info("FireOff backend started in %s mode", settings.environment)
    try:
        yield
    finally:
        scheduler.stop()


app = FastAPI(
    title="FireOff Wildfire Intelligence API",
    version="0.2.0",
    description=(
        "Offline-capable decision support for Nilgiris wildfire operations. "
        "Model status and SIMULATED/OBSERVED/PREDICTED labels "
        "must be preserved by clients."
    ),
    lifespan=lifespan,
)

cors_origins = list(settings.cors_origins)
allow_all_origins = "*" in cors_origins

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all_origins else cors_origins,
    allow_origin_regex=(
        None if allow_all_origins else (settings.cors_origin_regex or None)
    ),
    allow_credentials=not allow_all_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register all API routers.
for router in (
    health.router,
    prediction.router,
    forecast.router,
    viirs.router,
    incidents.router,
    simulation.router,
    routes.router,
    decisions.router,
    resources.router,
    model.router,
    mission01.router,
):
    app.include_router(router)


@app.exception_handler(ValueError)
async def value_error_handler(_: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(RuntimeError)
async def runtime_error_handler(_: Request, exc: RuntimeError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.get("/")
def root() -> dict[str, object]:
    return {
        "service": "FireOff Wildfire Intelligence API",
        "docs": "/docs",
        "health": "/api/health",
        "external_api_required": False,
    }
