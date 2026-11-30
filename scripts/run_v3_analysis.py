#!/usr/bin/env python3
"""Sequential analytics for the v3 Rust batch.

The v3 matrix is written by ``automata-cli batch`` as 54 run directories with
``manifest.txt``.  This script waits until all of them are completed, then runs
the heavy analyzers one by one so ClickHouse never receives several full scans
at once.

The analyzers connect to the ``automata_v3`` database, which contains
read-only cohort views over the physical tables.  That is what keeps v3
results separate from the frozen v2 runs even though both live in the same
ClickHouse instance.

Results go to ``data/v3/analysis`` and ``data/v3/plots``; existing v2 reports
are never touched.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "v3"
OUTPUT_DIR = DATA_DIR / "analysis"
PLOTS_DIR = DATA_DIR / "plots"
LOG_PATH = OUTPUT_DIR / "analysis.log"
STATUS_PATH = OUTPUT_DIR / "analysis_status.json"

STEPS = [
    ("validate_v3", ["scripts/validate_v3_batch.py", "--full"]),
    ("baseline_9", ["scripts/baseline_9.py"]),
    ("hypotheses_9", ["scripts/hypotheses_9.py"]),
    ("mega_research", ["scripts/mega_research.py"]),
    ("sunday_reset", ["scripts/sunday_reset_analysis.py"]),
    ("research_analyzer", ["scripts/research_analyzer.py"]),
    ("advanced_research", ["scripts/advanced_research.py"]),
    ("contact_emotions", ["scripts/contact_emotions_analysis.py"]),
]


def completed_runs() -> int:
    count = 0
    for manifest in DATA_DIR.glob("Run*/manifest.txt"):
        try:
            fields = {}
            for line in manifest.read_text(encoding="utf-8").splitlines():
                key, _, value = line.partition("=")
                fields[key] = value
            if fields.get("status") == "completed":
                count += 1
        except OSError:
            continue
    return count


def python_bin() -> str:
    candidate = ROOT / "venv" / "bin" / "python"
    if candidate.exists():
        return str(candidate)
    return sys.executable


def analysis_env() -> dict[str, str]:
    env = os.environ.copy()
    env.update(
        {
            "AUTOMATA_COHORT": "v3",
            "AUTOMATA_RUN_MIN": "55",
            "AUTOMATA_RUN_MAX": "108",
            "CLICKHOUSE_DATABASE": "automata_v3",
            "AUTOMATA_OUTPUT_DIR": str(OUTPUT_DIR),
            "AUTOMATA_PLOTS_DIR": str(PLOTS_DIR),
        }
    )
    return env


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--expected", type=int, default=54,
        help="How many completed v3 manifests must exist before analysis",
    )
    parser.add_argument(
        "--force", action="store_true",
        help="Run even if the batch is not complete",
    )
    parser.add_argument(
        "--only", action="append", default=None,
        help="Step name (can be repeated)",
    )
    args = parser.parse_args()

    done = completed_runs()
    if done < args.expected and not args.force:
        print(
            f"Batch is not complete: {done}/{args.expected} completed runs. "
            "Analytics not started (use --force to override).",
            flush=True,
        )
        return 2

    selected = [
        (name, cmd) for name, cmd in STEPS
        if not args.only or name in set(args.only)
    ]
    if not selected:
        print("No steps selected.", flush=True)
        return 2

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    PLOTS_DIR.mkdir(parents=True, exist_ok=True)
    started_at = datetime.now(timezone.utc).isoformat()
    results = []
    env = analysis_env()

    with open(LOG_PATH, "a", encoding="utf-8") as log:
        log.write(
            f"\n===== v3 analysis start {started_at} "
            f"(completed={done}/{args.expected}) =====\n"
        )
        log.flush()

        for name, cmd in selected:
            step_start = time.time()
            print(f"\n▶ {name}: {' '.join(cmd)}", flush=True)
            log.write(f"\n--- {name}: {' '.join(cmd)} ---\n")
            log.flush()
            returncode = subprocess.call(
                [python_bin(), *cmd],
                cwd=ROOT,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            elapsed = round(time.time() - step_start, 1)
            ok = returncode == 0
            results.append(
                {
                    "step": name,
                    "command": cmd,
                    "returncode": returncode,
                    "ok": ok,
                    "elapsed_seconds": elapsed,
                }
            )
            print(
                f"{'✅' if ok else '❌'} {name}: "
                f"{'ok' if ok else f'code {returncode}'} in {elapsed:.0f} s",
                flush=True,
            )
            log.write(
                f"--- {name}: returncode={returncode}, {elapsed:.0f} s ---\n"
            )
            log.flush()
            if name == "validate_v3" and not ok:
                log.write(
                    "validation failed; heavy analyzers are not started\n"
                )
                log.flush()
                break

    payload = {
        "schema": "automata-analysis-status/v1",
        "cohort": "v3",
        "database": "automata_v3",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "started_at": started_at,
        "completed_runs": done,
        "expected_runs": args.expected,
        "ok": all(item["ok"] for item in results),
        "steps": results,
    }
    STATUS_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\nStatus: {STATUS_PATH}", flush=True)
    print(f"Log:    {LOG_PATH}", flush=True)
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
