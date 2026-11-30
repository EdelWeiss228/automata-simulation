#!/usr/bin/env python3
"""Integrity validation for the complete v3 Rust batch.

The script runs next to ClickHouse and writes
``data/v3/analysis/validation_v3.json`` plus a markdown summary.  It checks the
run manifests, the cohort views, the calendar, interaction/state/relation
coverage and the new per-contact emotion columns.  Exit code 1 means at least
one check failed.

The strongest determinism check compares every manifest with the archived
first-pass manifest: logging the per-contact emotions must not change the
simulated trajectory, so ``state_hash``, interaction totals and outcome
counters have to match exactly.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

import clickhouse_connect

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("AUTOMATA_V3_DATA", ROOT / "data" / "v3"))
ARCHIVE_DIR = Path(
    os.getenv("AUTOMATA_V3_FIRST_PASS", ROOT / "data" / "v3_first_pass")
)
OUTPUT_DIR = Path(os.getenv("AUTOMATA_OUTPUT_DIR", DATA_DIR / "analysis"))
DATABASE = os.getenv("CLICKHOUSE_DATABASE", "automata_v3")

EXPECTED_RUNS = 54
EXPECTED_DAYS = 1213
EXPECTED_SUNDAYS = 173
# Day 0 (2024-09-01) is a Sunday: the runner still writes the initial state
# snapshot at slot 0, then states are logged at CLEANUP on 1040 non-Sundays.
EXPECTED_LOGGED_DAYS = EXPECTED_DAYS - EXPECTED_SUNDAYS + 1
EXPECTED_SEMESTERS = 8
EXPECTED_AGENTS = 1620

EMOTION_AXES = [
    "sadness_joy",
    "fear_calm",
    "anger_humility",
    "disgust_acceptance",
    "habit_surprise",
    "shame_confidence",
    "alienation_openness",
]
EMOTION_COLUMNS = [
    f"{prefix}_{axis}" for prefix in ("from", "to") for axis in EMOTION_AXES
]
ARCHETYPES = {
    "Erudition",
    "Enigmata",
    "Harmony",
    "Hunt",
    "Elation",
    "Preservation",
    "Nihility",
    "Trailblaze",
    "Remembrance",
}
DETERMINISTIC_FIELDS = (
    "days_completed",
    "interactions",
    "state_hash",
    "successes",
    "failures",
    "refusals",
)


def connect():
    host = os.getenv("CLICKHOUSE_HOST", "db.georgytadjiev.ink")
    port = int(os.getenv("CLICKHOUSE_PORT", "443"))
    user = os.getenv("CLICKHOUSE_USER", "default")
    password = os.getenv("CLICKHOUSE_PASSWORD", "clickhouse_pass")
    secure = os.getenv("CLICKHOUSE_SECURE", "True").lower() in (
        "true",
        "1",
        "yes",
    )
    return clickhouse_connect.get_client(
        host=host,
        port=port,
        username=user,
        password=password,
        secure=secure,
        database=DATABASE,
        autogenerate_session_id=False,
        connect_timeout=120,
        send_receive_timeout=300 if secure else 900,
    )


def read_fields(path: Path) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        key, _, value = line.partition("=")
        fields[key.strip()] = value.strip()
    return fields


def nonzero_emotion_sql() -> str:
    return " OR ".join(f"{column} != 0" for column in EMOTION_COLUMNS)


class Validator:
    def __init__(self, client, full: bool):
        self.client = client
        self.full = full
        self.checks: list[dict[str, Any]] = []
        self.manifests: dict[str, dict[str, str]] = {}

    # ── utilities ──────────────────────────────────────────────────────
    def q(self, sql: str):
        return self.client.query_df(sql)

    def scalar(self, sql: str):
        frame = self.q(sql)
        return frame.iloc[0, 0]

    def check(
        self, name: str, ok: bool, detail: str, value: Any = None
    ) -> None:
        self.checks.append(
            {"name": name, "ok": bool(ok), "detail": detail, "value": value}
        )
        print(f"{'✅' if ok else '❌'} {name}: {detail}", flush=True)

    def run_id(self, scenario_name: str) -> str:
        return self.manifests[scenario_name]["run_id"]

    # ── checks ─────────────────────────────────────────────────────────
    def check_manifests(self) -> None:
        paths = sorted(DATA_DIR.glob("Run*/manifest.txt"))
        for path in paths:
            fields = read_fields(path)
            name = fields.get("scenario_name", path.parent.name)
            if name != path.parent.name:
                self.check(
                    "manifest_directory_name",
                    False,
                    f"{path.parent.name}: scenario_name={name}",
                )
                return
            self.manifests[name] = fields

        names = sorted(self.manifests)
        numbers = sorted(
            int(fields.get("run_number", "0"))
            for fields in self.manifests.values()
        )
        run_ids = [fields.get("run_id", "") for fields in self.manifests.values()]
        statuses = [fields.get("status", "") for fields in self.manifests.values()]
        days = [
            int(fields.get("days_completed", "0"))
            for fields in self.manifests.values()
        ]
        interactions = [
            int(fields.get("interactions", "0"))
            for fields in self.manifests.values()
        ]
        hashes = [
            fields.get("state_hash", "") for fields in self.manifests.values()
        ]

        self.check(
            "manifest_count",
            len(names) == EXPECTED_RUNS,
            f"manifests={len(names)}/{EXPECTED_RUNS}",
            len(names),
        )
        self.check(
            "manifest_numbers",
            numbers == list(range(55, 109)),
            f"run numbers {numbers[0] if numbers else '?'}–"
            f"{numbers[-1] if numbers else '?'}, unique={len(set(numbers))}",
        )
        self.check(
            "manifest_status",
            all(status == "completed" for status in statuses),
            f"completed={sum(status == 'completed' for status in statuses)}"
            f"/{len(statuses)}, other={sorted(set(statuses) - {'completed'})}",
        )
        self.check(
            "manifest_days",
            all(value == EXPECTED_DAYS for value in days),
            f"days_completed={sorted(set(days))}, expected {EXPECTED_DAYS}",
        )
        self.check(
            "manifest_interactions",
            all(value > 0 for value in interactions),
            f"min={min(interactions) if interactions else 0}, "
            f"max={max(interactions) if interactions else 0}, "
            f"total={sum(interactions)}",
        )
        self.check(
            "manifest_state_hashes",
            all(
                value.startswith("0x")
                and value not in ("0x0", "0x0000000000000000", "")
                for value in hashes
            ),
            f"unique hashes={len(set(hashes))}/{len(hashes)}",
        )
        self.check(
            "manifest_unique_run_ids",
            len(set(run_ids)) == len(run_ids),
            f"unique run_ids={len(set(run_ids))}/{len(run_ids)}",
        )

    def check_archive(self) -> None:
        if not ARCHIVE_DIR.is_dir():
            self.check(
                "first_pass_archive",
                False,
                f"archive directory not found: {ARCHIVE_DIR}",
            )
            return

        missing = []
        mismatched = []
        compared = 0
        for name, fields in sorted(self.manifests.items()):
            path = ARCHIVE_DIR / name / "manifest.txt"
            if not path.exists():
                missing.append(name)
                continue
            archived = read_fields(path)
            compared += 1
            differences = {
                key: (fields.get(key), archived.get(key))
                for key in DETERMINISTIC_FIELDS
                if fields.get(key) != archived.get(key)
            }
            if differences:
                mismatched.append({"scenario": name, "fields": differences})

        self.check(
            "first_pass_archive_present",
            not missing,
            f"compared={compared}, missing={len(missing)}",
            missing[:10] or None,
        )
        self.check(
            "first_pass_hash_parity",
            not mismatched,
            f"identical deterministic fields for {compared - len(mismatched)}"
            f"/{compared} runs",
            mismatched[:5] or None,
        )

    def check_runs(self) -> None:
        frame = self.q(
            """
            SELECT run_id, scenario_name
            FROM simulation_runs
            ORDER BY scenario_name
            """
        )
        db_names = {str(row.scenario_name) for row in frame.itertuples()}
        db_ids = {str(row.run_id) for row in frame.itertuples()}
        manifest_names = set(self.manifests)
        manifest_ids = {
            fields.get("run_id", "") for fields in self.manifests.values()
        }
        self.check(
            "cohort_runs",
            len(frame) == EXPECTED_RUNS and len(db_ids) == EXPECTED_RUNS,
            f"rows={len(frame)}, unique run_ids={len(db_ids)}",
        )
        self.check(
            "manifest_matches_runs",
            db_names == manifest_names and db_ids == manifest_ids,
            f"scenarios only-in-db={len(db_names - manifest_names)}, "
            f"only-in-manifest={len(manifest_names - db_names)}, "
            f"run_ids only-in-db={len(db_ids - manifest_ids)}",
        )

    def check_timings(self) -> None:
        frame = self.q(
            """
            SELECT scenario,
                   status,
                   days,
                   semesters,
                   agents,
                   interactions,
                   wall_seconds
            FROM run_timings
            """
        )
        bad_status = frame[frame["status"] != "completed"]
        bad_days = frame[frame["days"] != EXPECTED_DAYS]
        bad_semesters = frame[frame["semesters"] != EXPECTED_SEMESTERS]
        bad_agents = frame[frame["agents"] != EXPECTED_AGENTS]
        bad_wall = frame[frame["wall_seconds"] <= 0]
        self.check(
            "timings",
            len(frame) == EXPECTED_RUNS
            and bad_status.empty
            and bad_days.empty
            and bad_semesters.empty
            and bad_agents.empty
            and bad_wall.empty,
            f"rows={len(frame)}, status!=completed={len(bad_status)}, "
            f"days!={EXPECTED_DAYS}={len(bad_days)}, "
            f"semesters!={EXPECTED_SEMESTERS}={len(bad_semesters)}, "
            f"agents!={EXPECTED_AGENTS}={len(bad_agents)}, "
            f"wall<=0={len(bad_wall)}, "
            f"total wall={frame['wall_seconds'].sum() / 3600:.1f} h",
            bad_status.head(5).to_dict("records") if not bad_status.empty else None,
        )

        expected = {
            fields["scenario_name"]: int(fields.get("interactions", "0"))
            for fields in self.manifests.values()
        }
        bad_counts = [
            {
                "scenario": str(row.scenario),
                "timing": int(row.interactions),
                "manifest": expected.get(str(row.scenario)),
            }
            for row in frame.itertuples()
            if expected.get(str(row.scenario)) != int(row.interactions)
        ]
        self.check(
            "timing_interactions_match_manifest",
            not bad_counts,
            f"mismatches={len(bad_counts)}",
            bad_counts[:5] or None,
        )

    def check_calendar(self) -> None:
        frame = self.q(
            """
            SELECT run_id,
                   count() AS rows,
                   uniqExact(day_id) AS days,
                   min(day_id) AS first_day,
                   max(day_id) AS last_day,
                   countIf(is_sunday = 1) AS sundays,
                   countIf(toMonth(date) IN (7, 8)) AS summer_days,
                   countIf(weekday != toDayOfWeek(date) % 7) AS bad_weekday,
                   countIf(is_sunday != (weekday = 0)) AS bad_sunday
            FROM simulation_days
            GROUP BY run_id
            """
        )
        bad = frame[
            (frame["rows"] != EXPECTED_DAYS)
            | (frame["days"] != EXPECTED_DAYS)
            | (frame["first_day"] != 0)
            | (frame["last_day"] != EXPECTED_DAYS - 1)
            | (frame["sundays"] != EXPECTED_SUNDAYS)
            | (frame["summer_days"] != 0)
            | (frame["bad_weekday"] != 0)
            | (frame["bad_sunday"] != 0)
        ]
        self.check(
            "calendar",
            len(frame) == EXPECTED_RUNS and bad.empty,
            f"runs={len(frame)}, rows/day_id={EXPECTED_DAYS}, "
            f"sundays={EXPECTED_SUNDAYS}, summer=0, "
            f"bad runs={len(bad)}",
            bad.head(5).to_dict("records") if not bad.empty else None,
        )

    def check_interactions(self) -> None:
        frame = self.q(
            f"""
            SELECT run_id,
                   count() AS rows,
                   countIf({nonzero_emotion_sql()}) AS nonzero,
                   uniqExact(day_id) AS days,
                   min(day_id) AS first_day,
                   max(day_id) AS last_day
            FROM interactions
            GROUP BY run_id
            """
        )
        frame["coverage"] = frame["nonzero"] / frame["rows"].clip(lower=1)
        total_rows = int(frame["rows"].sum())
        total_nonzero = int(frame["nonzero"].sum())
        expected = {
            fields["run_id"]: int(fields.get("interactions", "0"))
            for fields in self.manifests.values()
        }
        bad_counts = [
            {
                "run_id": str(row.run_id),
                "clickhouse": int(row.rows),
                "manifest": expected.get(str(row.run_id)),
            }
            for row in frame.itertuples()
            if expected.get(str(row.run_id)) != int(row.rows)
        ]
        bad_days = frame[
            (frame["last_day"] != EXPECTED_DAYS - 1)
            | (frame["days"] != EXPECTED_DAYS - EXPECTED_SUNDAYS)
        ]
        low_coverage = frame[frame["coverage"] < 0.4]
        self.check(
            "interaction_counts",
            len(frame) == EXPECTED_RUNS and not bad_counts,
            f"runs={len(frame)}, rows={total_rows:,}, "
            f"mismatches={len(bad_counts)}".replace(",", " "),
            bad_counts[:5] or None,
        )
        self.check(
            "interaction_emotion_coverage",
            total_nonzero > 0 and low_coverage.empty,
            f"nonzero={total_nonzero:,}/{total_rows:,} "
            f"({100.0 * total_nonzero / max(total_rows, 1):.1f} %), "
            f"min run={100.0 * frame['coverage'].min():.1f} %".replace(",", " "),
            low_coverage[["run_id", "coverage"]].head(5).to_dict("records")
            if not low_coverage.empty
            else None,
        )
        self.check(
            "interaction_days",
            bad_days.empty,
            f"runs with last_day!={EXPECTED_DAYS - 1} or "
            f"days!={EXPECTED_DAYS - EXPECTED_SUNDAYS}: {len(bad_days)}",
            bad_days[["run_id", "last_day", "days"]].head(5).to_dict("records")
            if not bad_days.empty
            else None,
        )

    def check_duplicates(self) -> None:
        bad = []
        for position, (name, fields) in enumerate(sorted(self.manifests.items())):
            run_id = fields["run_id"]
            row = self.q(
                f"""
                SELECT count() AS rows,
                       uniqExact(tuple(day_id, slot_id, from_id, to_id, type))
                           AS unique_rows
                FROM interactions
                WHERE run_id = '{run_id}'
                """
            ).iloc[0]
            rows = int(row["rows"])
            unique_rows = int(row["unique_rows"])
            if rows != unique_rows:
                bad.append(
                    {
                        "scenario": name,
                        "rows": rows,
                        "unique": unique_rows,
                        "duplicates": rows - unique_rows,
                    }
                )
            if position % 10 == 0:
                print(
                    f"   … {position + 1}/{len(self.manifests)} runs checked",
                    flush=True,
                )
        self.check(
            "interaction_duplicates",
            not bad,
            f"runs={len(self.manifests)}, runs with duplicates={len(bad)}",
            bad[:5] or None,
        )

    def check_states(self) -> None:
        frame = self.q(
            """
            SELECT r.scenario_name AS scenario,
                   max(s.day_id) AS max_day,
                   uniqExact(s.day_id) AS logged_days,
                   count() AS states,
                   any(t.agents) AS population,
                   uniqExact(s.agent_id) AS ids
            FROM agent_states s
            JOIN simulation_runs r ON s.run_id = r.run_id
            JOIN run_timings t ON s.run_id = t.run_id
            GROUP BY scenario
            ORDER BY scenario
            """
        )
        frame["expected_states"] = frame["population"] * frame["logged_days"]
        bad = frame[
            (frame["max_day"] != EXPECTED_DAYS - 1)
            | (frame["states"] != frame["expected_states"])
            | (frame["ids"] < frame["population"])
            | (frame["logged_days"] != EXPECTED_LOGGED_DAYS)
        ]
        self.check(
            "state_grid",
            len(frame) == EXPECTED_RUNS and bad.empty,
            f"runs={len(frame)}, states={int(frame['states'].sum()):,}, "
            f"population={sorted(frame['population'].unique())}, "
            f"logged_days={sorted(frame['logged_days'].unique())}".replace(
                ",", " "
            ),
            bad.head(5).to_dict("records") if not bad.empty else None,
        )

    def check_registry(self) -> None:
        frame = self.q(
            """
            SELECT r.scenario_name AS scenario,
                   count() AS rows,
                   uniqExact(g.agent_id) AS ids,
                   uniqExact(g.string_id) AS people
            FROM agent_registry g
            JOIN simulation_runs r ON g.run_id = r.run_id
            GROUP BY scenario
            ORDER BY scenario
            """
        )
        bad = frame[
            (frame["rows"] != frame["ids"]) | (frame["rows"] != frame["people"])
        ]
        self.check(
            "registry_unique",
            len(frame) == EXPECTED_RUNS and bad.empty,
            f"runs={len(frame)}, rows={int(frame['rows'].sum()):,}, "
            f"duplicate runs={len(bad)}".replace(",", " "),
            bad.head(5).to_dict("records") if not bad.empty else None,
        )

        placeholders = ", ".join(f"'{value}'" for value in sorted(ARCHETYPES))
        unknown = int(
            self.scalar(
                f"SELECT count() FROM agent_registry "
                f"WHERE archetype NOT IN ({placeholders})"
            )
        )
        self.check(
            "registry_archetypes",
            unknown == 0,
            f"rows with unknown archetype={unknown}",
            unknown,
        )

    def check_post_rotation(self) -> None:
        frame = self.q(
            """
            SELECT r.scenario_name AS scenario,
                   count() AS post_ids,
                   countIf(s.agent_id != 0) AS with_states
            FROM agent_registry g
            JOIN simulation_runs r ON g.run_id = r.run_id
            LEFT JOIN (
                SELECT DISTINCT run_id, agent_id
                FROM agent_states
            ) s ON g.run_id = s.run_id AND g.agent_id = s.agent_id
            WHERE g.agent_id >= 1620
            GROUP BY scenario
            ORDER BY scenario
            """
        )
        if frame.empty:
            self.check(
                "post_rotation_agents_have_states",
                False,
                "registry has no stable ids >= 1620; numeric ids are being reused",
                None,
            )
            return
        bad = frame[(frame["post_ids"] == 0) | (frame["with_states"] != frame["post_ids"])]
        self.check(
            "post_rotation_agents_have_states",
            len(frame) == EXPECTED_RUNS and bad.empty,
            f"runs={len(frame)}, post-rotation ids={int(frame['post_ids'].sum())}, "
            f"bad runs={len(bad)}",
            bad.head(5).to_dict("records") if not bad.empty else None,
        )

    def check_id_coverage(self) -> None:
        if not self.full:
            self.check(
                "id_coverage",
                True,
                "skipped (run without --full)",
            )
            return
        queries = {
            "states": ("agent_states", "agent_id"),
            "interactions_from": ("interactions", "from_id"),
            "interactions_to": ("interactions", "to_id"),
            "relations_subject": ("agent_relations", "subject_id"),
            "relations_object": ("agent_relations", "object_id"),
        }
        results = {}
        for label, (table, column) in queries.items():
            print(f"   … checking {label}", flush=True)
            results[label] = int(
                self.scalar(
                    f"""
                    SELECT count()
                    FROM (
                        SELECT DISTINCT run_id, {column} AS agent_id
                        FROM {table}
                    ) x
                    LEFT ANTI JOIN agent_registry r
                        ON x.run_id = r.run_id AND x.agent_id = r.agent_id
                    """
                )
            )
        self.check(
            "ids_resolve_to_registry",
            all(value == 0 for value in results.values()),
            "missing ids by source: "
            + ", ".join(f"{key}={value}" for key, value in results.items()),
            results,
        )

    def check_emotion_range(self) -> None:
        expr_max = "greatest(" + ", ".join(EMOTION_AXES) + ")"
        expr_min = "least(" + ", ".join(EMOTION_AXES) + ")"
        frame = self.q(
            f"""
            SELECT minIf({expr_min}, day_id > 0) AS min_value,
                   maxIf({expr_max}, day_id > 0) AS max_value,
                   countIf(day_id > 0 AND ({expr_max} >= 30 OR {expr_min} <= -30))
                       AS saturated,
                   countIf(day_id = 0 AND ({expr_max} >= 30 OR {expr_min} <= -30))
                       AS day0_boundary
            FROM agent_states
            """
        ).iloc[0]
        min_value = float(frame["min_value"])
        max_value = float(frame["max_value"])
        saturated = int(frame["saturated"])
        day0_boundary = int(frame["day0_boundary"])
        self.check(
            "emotions_not_saturated_after_init",
            saturated == 0 and min_value >= -30 and max_value <= 30,
            f"range after day 0=[{min_value:.0f}, {max_value:.0f}], "
            f"saturated={saturated}, day0 boundary rows={day0_boundary}",
            {
                "min": min_value,
                "max": max_value,
                "saturated_rows": saturated,
                "day0_boundary_rows": day0_boundary,
            },
        )

    def check_final_relations(self) -> None:
        frame = self.q(
            f"""
            SELECT r.scenario_name AS scenario,
                   count() AS final_rows,
                   uniqExact(rel.subject_id) AS subjects
            FROM agent_relations rel
            JOIN simulation_runs r ON rel.run_id = r.run_id
            WHERE rel.day_id = {EXPECTED_DAYS - 1}
            GROUP BY scenario
            ORDER BY scenario
            """
        )
        bad = frame[frame["final_rows"] == 0]
        self.check(
            "final_day_relations",
            len(frame) == EXPECTED_RUNS and bad.empty,
            f"runs with rows={len(frame)}/{EXPECTED_RUNS}, "
            f"empty={len(bad)}, rows={int(frame['final_rows'].sum()):,}".replace(
                ",", " "
            ),
            bad.head(5).to_dict("records") if not bad.empty else None,
        )

    def check_cohort_views(self) -> None:
        counts = {}
        for cohort in ("v2", "v3"):
            counts[cohort] = int(
                self.scalar(f"SELECT count() FROM automata_{cohort}.simulation_runs")
            )
        overlap = int(
            self.scalar(
                """
                SELECT count()
                FROM automata_v3.simulation_runs v3
                WHERE v3.run_id IN (SELECT run_id FROM automata_v2.simulation_runs)
                """
            )
        )
        self.check(
            "cohort_views",
            counts["v2"] == EXPECTED_RUNS
            and counts["v3"] == EXPECTED_RUNS
            and overlap == 0,
            f"v2={counts['v2']}, v3={counts['v3']}, overlap={overlap}",
            counts,
        )

    # ── run ────────────────────────────────────────────────────────────
    def run(self) -> dict[str, Any]:
        steps = [
            self.check_manifests,
            self.check_archive,
            self.check_runs,
            self.check_timings,
            self.check_calendar,
            self.check_interactions,
            self.check_duplicates,
            self.check_states,
            self.check_registry,
            self.check_post_rotation,
            self.check_id_coverage,
            self.check_emotion_range,
            self.check_final_relations,
            self.check_cohort_views,
        ]
        for step in steps:
            try:
                step()
            except Exception as exc:  # noqa: BLE001
                self.checks.append(
                    {
                        "name": step.__name__,
                        "ok": False,
                        "detail": f"check failed: {exc}",
                        "value": None,
                    }
                )
                print(f"❌ {step.__name__}: {exc}", flush=True)

        ok = all(check["ok"] for check in self.checks)
        return {
            "schema": "automata-v3-validation/1",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "database": DATABASE,
            "expected": {
                "runs": EXPECTED_RUNS,
                "days": EXPECTED_DAYS,
                "sundays": EXPECTED_SUNDAYS,
                "semesters": EXPECTED_SEMESTERS,
                "agents": EXPECTED_AGENTS,
            },
            "ok": ok,
            "checks": self.checks,
        }


def render_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Проверка батча v3 Rust",
        "",
        f"Сформировано: `{report['generated_at']}`",
        f"База: `{report['database']}`",
        "",
        f"**Итог:** {'✅ OK' if report['ok'] else '❌ ЕСТЬ ОШИБКИ'}",
        "",
        "| Проверка | Результат | Детали |",
        "|---|---|---|",
    ]
    for check in report["checks"]:
        mark = "✅" if check["ok"] else "❌"
        detail = str(check["detail"]).replace("|", "\\|").replace("\n", " ")
        lines.append(f"| `{check['name']}` | {mark} | {detail} |")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--full",
        action="store_true",
        help="Also verify that every logged id resolves to agent_registry "
        "(scans all relations; slow)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUTPUT_DIR,
        help="Directory for validation_v3.json and .md",
    )
    args = parser.parse_args()

    args.output.mkdir(parents=True, exist_ok=True)
    print("🔌  Подключение к ClickHouse…", flush=True)
    validator = Validator(connect(), full=args.full)
    report = validator.run()

    json_path = args.output / "validation_v3.json"
    md_path = args.output / "validation_v3.md"
    json_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    md_path.write_text(render_markdown(report), encoding="utf-8")
    print(f"📄  Отчёт: {json_path}", flush=True)
    print(f"📄  Сводка: {md_path}", flush=True)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
