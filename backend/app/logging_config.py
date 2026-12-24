"""Structured logging configuration."""

from __future__ import annotations

import logging
import sys

from .config import settings


def configure_logging() -> logging.Logger:
    level = getattr(logging, settings.log_level, logging.INFO)
    logging.basicConfig(
        level=level,
        stream=sys.stdout,
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    )
    logger = logging.getLogger("fireoff")
    logger.setLevel(level)
    return logger


logger = configure_logging()
