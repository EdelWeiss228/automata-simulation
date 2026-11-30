"""Cohort selection shared by the v2 and v3 analyzers.

v2 (scenarios 1--54) and v3 (scenarios 55--108) live in the same ClickHouse
database and use the same table schemas.  A cohort is selected by the numeric
prefix of ``scenario_name`` so an analyzer never mixes the two experiments.

Environment variables
---------------------
``AUTOMATA_COHORT``
    Human-readable cohort name (``v2`` by default).
``AUTOMATA_RUN_MIN`` / ``AUTOMATA_RUN_MAX``
    Inclusive scenario-number range (``1``/``54`` by default).
``AUTOMATA_OUTPUT_DIR`` / ``AUTOMATA_PLOTS_DIR``
    Where the reports and plots are written.

The v3 run numbers are scenario-major: 55--57 are the three initializations
of the base scenario Run01, 58--60 are Run02, and so on.  ``base_run_number``
maps them back to the v2 series so the existing homogeneous/heterogeneous
classification keeps working.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

V3_FIRST_RUN = 55
V3_LAST_RUN = 108

ROOT = Path(__file__).resolve().parent.parent


def _path_env(name: str, default: str) -> Path:
    value = Path(os.getenv(name, default))
    return value if value.is_absolute() else ROOT / value


COHORT = os.getenv("AUTOMATA_COHORT", "v2")
# По умолчанию подключаемся к cohort-view, а не к physical `default`:
# иначе ручной запуск анализатора смешал бы v2 и v3.
DATABASE = os.getenv("CLICKHOUSE_DATABASE", f"automata_{COHORT}")
RUN_MIN = int(os.getenv("AUTOMATA_RUN_MIN", "1"))
RUN_MAX = int(os.getenv("AUTOMATA_RUN_MAX", "54"))
OUTPUT_DIR = _path_env("AUTOMATA_OUTPUT_DIR", "data/output")
PLOTS_DIR = _path_env("AUTOMATA_PLOTS_DIR", "data/plots")

HOMOGENEOUS_RUNS = {f"Run{number:02d}" for number in range(1, 8)}
HOMOGENEOUS_RUNS.update({"Run15", "Run16"})
HETEROGENEOUS_RUNS = {f"Run{number:02d}" for number in range(8, 15)}
HETEROGENEOUS_RUNS.update({"Run17", "Run18"})


def run_scope(alias: str = "") -> str:
    """SQL predicate selecting the configured scenario-number range."""
    prefix = f"{alias}." if alias else ""
    return (
        f"toUInt32OrZero(extract({prefix}scenario_name, '^Run([0-9]+)')) "
        f"BETWEEN {RUN_MIN} AND {RUN_MAX}"
    )


def run_ids(alias: str = "simulation_runs") -> str:
    """SQL subquery with the run_ids of the configured cohort."""
    return f"SELECT run_id FROM {alias} WHERE {run_scope(alias)}"


def base_run_number(value: str) -> int:
    """Return the base Run01--Run18 number for a scenario or run name."""
    prefix = value.split("_", 1)[0].upper()
    if not prefix.startswith("RUN"):
        return 0
    try:
        number = int(prefix[3:])
    except ValueError:
        return 0
    if V3_FIRST_RUN <= number <= V3_LAST_RUN:
        return (number - V3_FIRST_RUN) // 3 + 1
    return number


def normalize_run_name(value: str) -> str:
    """Map a scenario-specific v3 ``run_name`` to its base series name.

    v2 stored one ``run_name`` per series (``Run01_Erudition``) for all three
    initializations, so analyzers group by it to compare EMPTY/MIXED/RANDOM.
    The Rust runner names each v3 scenario separately
    (``Run55_Erudition``/``Run56_Erudition``/``Run57_Erudition``), which would
    make every group a singleton.  Map the numeric prefix back to the base
    Run01--Run18 series while keeping the archetype suffix.
    """
    match = re.match(r"^Run(\d+)(_.*)$", value)
    if not match:
        return value
    number = int(match.group(1))
    if not (V3_FIRST_RUN <= number <= V3_LAST_RUN):
        return value
    return f"Run{base_run_number(value):02d}{match.group(2)}"


def run_key(value: str) -> str:
    """Normalize ``Run55_...`` to the base ``Run01`` key."""
    return f"Run{base_run_number(value):02d}"


def is_homogeneous(value: str) -> bool:
    return run_key(value) in HOMOGENEOUS_RUNS


def run_group(value: str) -> str:
    """English group name used by research_analyzer."""
    return "homogeneous" if is_homogeneous(value) else "heterogeneous"


def run_group_ru(value: str) -> str:
    """Russian group name used by the report scripts."""
    return "Гомогенные" if is_homogeneous(value) else "Гетерогенные"
