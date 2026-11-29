#!/usr/bin/env python3
"""Per-contact emotional state analysis for the v3 Rust cohort.

The v3 runner stores both participants' seven-axis emotional vectors in every
``interactions`` row, immediately after that contact's reaction.  This report
aggregates those vectors by outcome, slot and day, and measures how strongly
the two sides of a contact are aligned.

Results are written next to the other v3 reports; v2 files are never touched.
"""

from __future__ import annotations

import os
import sys
import warnings
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

import clickhouse_connect
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

import cohort

warnings.filterwarnings("ignore")
matplotlib.rcParams["font.family"] = "DejaVu Sans"
matplotlib.rcParams["axes.unicode_minus"] = False

AXES = [
    "sadness_joy",
    "fear_calm",
    "anger_humility",
    "disgust_acceptance",
    "habit_surprise",
    "shame_confidence",
    "alienation_openness",
]
AXES_RU = {
    "sadness_joy": "Печаль–Радость",
    "fear_calm": "Страх–Спокойствие",
    "anger_humility": "Гнев–Смирение",
    "disgust_acceptance": "Отвращение–Принятие",
    "habit_surprise": "Привычка–Удивление",
    "shame_confidence": "Стыд–Уверенность",
    "alienation_openness": "Отчуждение–Открытость",
}
OUTCOME_RU = {-1: "Неудача", 0: "Отказ", 1: "Успех"}
OUTCOME_COLORS = {-1: "#E53935", 0: "#FB8C00", 1: "#43A047"}
DPI_PNG = 180
DPI_PDF = 140


def connect():
    host = os.getenv("CLICKHOUSE_HOST", "db.georgytadjiev.ink")
    port = int(os.getenv("CLICKHOUSE_PORT", "443"))
    user = os.getenv("CLICKHOUSE_USER", "default")
    password = os.getenv("CLICKHOUSE_PASSWORD", "clickhouse_pass")
    secure = os.getenv("CLICKHOUSE_SECURE", "True").lower() in ("true", "1", "yes")
    read_timeout = 95 if secure else 600
    return clickhouse_connect.get_client(
        host=host,
        port=port,
        username=user,
        password=password,
        secure=secure,
        database=cohort.DATABASE,
        autogenerate_session_id=False,
        connect_timeout=120,
        send_receive_timeout=read_timeout,
    )


def savefig(fig: plt.Figure, name: str) -> Path:
    png = cohort.PLOTS_DIR / f"{name}.png"
    pdf = cohort.PLOTS_DIR / f"{name}.pdf"
    fig.savefig(png, dpi=DPI_PNG, bbox_inches="tight")
    fig.savefig(pdf, dpi=DPI_PDF, bbox_inches="tight")
    plt.close(fig)
    return png


def img_md(path: Path, caption: str) -> str:
    rel = os.path.relpath(path, cohort.OUTPUT_DIR)
    return f"\n![{caption}]({rel})\n*{caption}*\n"


def sums_sql(prefix: str) -> str:
    return ",\n       ".join(
        f"sum({prefix}_{axis}) AS {prefix}_{axis}_sum,\n"
        f"       sum(abs({prefix}_{axis})) AS {prefix}_{axis}_abs"
        for axis in AXES
    )


def nonzero_sql() -> str:
    parts = []
    for prefix in ("from", "to"):
        for axis in AXES:
            parts.append(f"{prefix}_{axis} != 0")
    return " OR ".join(parts)


def main() -> int:
    cohort.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    cohort.PLOTS_DIR.mkdir(parents=True, exist_ok=True)
    print("🔌  Подключение к ClickHouse…", flush=True)
    client = connect()

    scope = cohort.run_ids()
    sql = f"""
        SELECT run_id, day_id, slot_id, type,
               count() AS contacts,
               countIf({nonzero_sql()}) AS nonzero,
               {sums_sql("from")},
               {sums_sql("to")}
        FROM interactions
        WHERE run_id IN ({scope})
        GROUP BY run_id, day_id, slot_id, type
    """
    print("📥  Агрегация эмоций после контактов…", flush=True)
    frame = client.query_df(sql)
    if frame.empty:
        print("Нет данных: v3-прогоны ещё не записали контакты.", flush=True)
        return 2

    frame["type"] = frame["type"].astype(int)
    frame["slot_id"] = frame["slot_id"].astype(int)
    frame["day_id"] = frame["day_id"].astype(int)
    for column in frame.columns:
        if column.endswith("_sum") or column.endswith("_abs"):
            frame[column] = frame[column].astype(float)

    frame["from_abs_total"] = frame[[f"from_{axis}_abs" for axis in AXES]].sum(axis=1)
    frame["to_abs_total"] = frame[[f"to_{axis}_abs" for axis in AXES]].sum(axis=1)
    frame["intensity"] = (
        frame["from_abs_total"] + frame["to_abs_total"]
    ) / (2.0 * len(AXES) * frame["contacts"].clip(lower=1))
    frame["weighted_intensity"] = frame["intensity"] * frame["contacts"]

    total_contacts = float(frame["contacts"].sum())
    total_nonzero = float(frame["nonzero"].sum())

    def weighted(group: pd.DataFrame) -> dict[str, float]:
        contacts = float(group["contacts"].sum())
        if contacts <= 0:
            return {}
        values = {"contacts": contacts}
        for prefix in ("from", "to"):
            for axis in AXES:
                values[f"{prefix}_{axis}"] = (
                    float(group[f"{prefix}_{axis}_sum"].sum()) / contacts
                )
                values[f"{prefix}_{axis}_abs"] = (
                    float(group[f"{prefix}_{axis}_abs"].sum()) / contacts
                )
        return values

    by_outcome = {
        outcome: weighted(frame[frame["type"] == outcome])
        for outcome in (-1, 0, 1)
    }

    def intensity_table(keys: list[str]) -> pd.DataFrame:
        table = (
            frame.groupby(keys, as_index=False)
            .agg(
                contacts=("contacts", "sum"),
                weighted=("weighted_intensity", "sum"),
            )
        )
        table["intensity"] = table["weighted"] / table["contacts"].clip(lower=1)
        return table

    slot_table = intensity_table(["slot_id", "type"])
    day_table = intensity_table(["day_id", "type"])
    by_slot = {
        (int(row.slot_id), int(row.type)): float(row.intensity)
        for row in slot_table.itertuples()
    }
    by_day = {
        (int(row.day_id), int(row.type)): float(row.intensity)
        for row in day_table.itertuples()
    }

    # Dyadic alignment: Pearson correlation between the two sides of a contact.
    corr_sql = f"""
        SELECT type,
               {", ".join(
                   f"corr(from_{axis}, to_{axis}) AS {axis}"
                   for axis in AXES
               )}
        FROM interactions
        WHERE run_id IN ({scope})
        GROUP BY type
        ORDER BY type
    """
    print("📥  Корреляция сторон контакта…", flush=True)
    corr_frame = client.query_df(corr_sql).set_index("type")

    # ── Plot 1: mean emotional profile after a contact ──────────────────────
    fig, axes = plt.subplots(1, 2, figsize=(15, 5.5), sharey=True)
    for panel, prefix, title in (
        (axes[0], "from", "Инициатор"),
        (axes[1], "to", "Адресат"),
    ):
        matrix = np.array(
            [
                [by_outcome[outcome].get(f"{prefix}_{axis}", 0.0) for axis in AXES]
                for outcome in (-1, 0, 1)
            ]
        )
        image = panel.imshow(matrix, cmap="RdBu_r", vmin=-30, vmax=30, aspect="auto")
        panel.set_xticks(range(len(AXES)))
        panel.set_xticklabels([AXES_RU[axis] for axis in AXES], rotation=35, ha="right")
        panel.set_yticks(range(3))
        panel.set_yticklabels([OUTCOME_RU[outcome] for outcome in (-1, 0, 1)])
        panel.set_title(title)
        for row in range(3):
            for col in range(len(AXES)):
                panel.text(
                    col, row, f"{matrix[row, col]:.1f}",
                    ha="center", va="center", fontsize=8,
                    color="white" if abs(matrix[row, col]) > 15 else "black",
                )
    fig.colorbar(image, ax=axes, shrink=0.8, label="Средняя эмоция (x10)")
    fig.suptitle("Эмоциональное состояние сразу после контакта")
    path = savefig(fig, "19_contact_emotions_by_outcome")

    # ── Plot 2: emotional intensity by slot and outcome ─────────────────────
    fig, ax = plt.subplots(figsize=(10, 5))
    slots = sorted(frame["slot_id"].unique())
    width = 0.26
    for offset, outcome in enumerate((-1, 0, 1)):
        values = [
            by_slot.get((int(slot), outcome), 0.0)
            for slot in slots
        ]
        ax.bar(
            np.array(slots) + (offset - 1) * width,
            values,
            width=width,
            label=OUTCOME_RU[outcome],
            color=OUTCOME_COLORS[outcome],
        )
    ax.set_xlabel("Слот дня")
    ax.set_ylabel("Средняя |эмоция| после контакта")
    ax.set_xticks(slots)
    ax.set_title("Эмоциональная интенсивность по слотам и исходам")
    ax.legend(title="Исход")
    ax.grid(axis="y", alpha=0.3)
    path2 = savefig(fig, "20_contact_emotions_by_slot")

    # ── Plot 3: daily intensity ─────────────────────────────────────────────
    fig, ax = plt.subplots(figsize=(12, 5))
    for outcome in (-1, 0, 1):
        days = []
        values = []
        for day in sorted(frame["day_id"].unique()):
            intensity = by_day.get((int(day), outcome))
            if intensity is None:
                continue
            days.append(int(day))
            values.append(intensity)
        series = pd.Series(values, index=days).rolling(14, min_periods=1).mean()
        ax.plot(series.index, series.values, label=OUTCOME_RU[outcome], color=OUTCOME_COLORS[outcome])
    ax.set_xlabel("День симуляции")
    ax.set_ylabel("Средняя |эмоция| (скользящее среднее, 14 дней)")
    ax.set_title("Динамика эмоциональной интенсивности после контактов")
    ax.legend(title="Исход")
    ax.grid(alpha=0.3)
    path3 = savefig(fig, "21_contact_emotions_daily")

    # ── Plot 4: dyadic alignment ────────────────────────────────────────────
    fig, ax = plt.subplots(figsize=(10, 4.5))
    matrix = np.array(
        [
            [float(corr_frame.loc[outcome, axis]) if outcome in corr_frame.index else np.nan for axis in AXES]
            for outcome in (-1, 0, 1)
        ]
    )
    image = ax.imshow(matrix, cmap="viridis", vmin=-1, vmax=1, aspect="auto")
    ax.set_xticks(range(len(AXES)))
    ax.set_xticklabels([AXES_RU[axis] for axis in AXES], rotation=35, ha="right")
    ax.set_yticks(range(3))
    ax.set_yticklabels([OUTCOME_RU[outcome] for outcome in (-1, 0, 1)])
    for row in range(3):
        for col in range(len(AXES)):
            value = matrix[row, col]
            ax.text(
                col, row, "—" if np.isnan(value) else f"{value:.2f}",
                ha="center", va="center", fontsize=8,
                color="white" if abs(value) > 0.5 else "black",
            )
    fig.colorbar(image, ax=ax, label="Корреляция Пирсона")
    ax.set_title("Согласованность эмоций инициатора и адресата")
    path4 = savefig(fig, "22_contact_emotion_alignment")

    # ── Report ──────────────────────────────────────────────────────────────
    lines = [
        "# Эмоциональное состояние после контактов (v3)",
        "",
        f"Когорта: `{cohort.COHORT}` · база: `{cohort.DATABASE}` · "
        f"сценарии: {cohort.RUN_MIN}–{cohort.RUN_MAX}.",
        "",
        "## Покрытие",
        "",
        f"- Контактов: **{int(total_contacts):,}**".replace(",", " "),
        f"- Строк с ненулевым вектором: **{int(total_nonzero):,}** "
        f"({100.0 * total_nonzero / total_contacts:.1f} %).".replace(",", " "),
        "- В каждой строке сохранены семь осей инициатора и семь осей адресата "
        "сразу после реакции этого контакта.",
        "",
        "## Средний профиль по исходам",
        "",
        "| Исход | Контактов | Интенсивность (from) | Интенсивность (to) |",
        "|---|---:|---:|---:|",
    ]
    for outcome in (-1, 0, 1):
        item = by_outcome[outcome]
        from_intensity = sum(item.get(f"from_{axis}_abs", 0.0) for axis in AXES) / len(AXES)
        to_intensity = sum(item.get(f"to_{axis}_abs", 0.0) for axis in AXES) / len(AXES)
        lines.append(
            f"| {OUTCOME_RU[outcome]} | {int(item.get('contacts', 0)):,} | "
            f"{from_intensity:.2f} | {to_intensity:.2f} |".replace(",", " ")
        )
    lines += [
        "",
        "Интенсивность — среднее абсолютное значение по семи осям; шкала x10.",
        "",
        "## Средний профиль по осям",
        "",
        "| Ось | Успех (from) | Неудача (from) | Отказ (from) | Успех (to) | Неудача (to) | Отказ (to) |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for axis in AXES:
        row = [AXES_RU[axis]]
        for outcome in (1, -1, 0):
            row.append(f"{by_outcome[outcome].get(f'from_{axis}', 0.0):.2f}")
        for outcome in (1, -1, 0):
            row.append(f"{by_outcome[outcome].get(f'to_{axis}', 0.0):.2f}")
        lines.append("| " + " | ".join(row) + " |")
    lines += [
        "",
        "## Согласованность сторон",
        "",
        "Корреляция Пирсона между эмоцией инициатора и адресата по каждой оси:",
        "",
        "| Ось | Успех | Неудача | Отказ |",
        "|---|---:|---:|---:|",
    ]
    for axis in AXES:
        row = [AXES_RU[axis]]
        for outcome in (1, -1, 0):
            value = corr_frame.loc[outcome, axis] if outcome in corr_frame.index else np.nan
            row.append("—" if pd.isna(value) else f"{float(value):.3f}")
        lines.append("| " + " | ".join(row) + " |")
    lines += [
        "",
        img_md(path, "Рис. 19. Средний эмоциональный профиль после контакта."),
        img_md(path2, "Рис. 20. Эмоциональная интенсивность по слотам."),
        img_md(path3, "Рис. 21. Динамика интенсивности по дням."),
        img_md(path4, "Рис. 22. Согласованность эмоций сторон."),
    ]
    report = cohort.OUTPUT_DIR / "contact_emotions_report.md"
    report.write_text("\n".join(lines), encoding="utf-8")
    print(f"📄  Отчёт: {report}", flush=True)
    print(f"📊  Графики: {cohort.PLOTS_DIR}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
