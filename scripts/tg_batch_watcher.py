"""Telegram-бот наблюдения за прогонами automata v2 и v3.

Бот читает состояние сервера и не влияет на симуляцию, пока не попросят
перезапуск или остановку.  v2-corrected — замороженная Python-когорта,
v3 — Rust-ядро, которое пишет в ``data/v3`` и ClickHouse.

Активная когорта выбирается автоматически: если запущен Rust batch, бот
показывает и обслуживает его, иначе — v2.  Команды принимают явный ключ
когорты: ``/status v3``, ``/logs v2`` и т.п.

Запуск:
    ./venv/bin/python scripts/tg_batch_watcher.py

Токен и chat_id берутся из .env:
    TELEGRAM_BOT_TOKEN=...
    TELEGRAM_CHAT_ID=...
"""

from __future__ import annotations

import glob
import html
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_ROOT = os.path.join(ROOT, "data")
EXTERNAL_DISK = "/run/media/georgiy/home_external"

# Логи анализаторов лежат рядом с batch.log, но называются по-разному:
# analysis_*.out, mega_*.out, hypotheses_*.out, sunday_*.out и т.п.
ANALYZER_LOG_GLOBS = (
    "analysis*.out", "mega_*.out", "hypotheses_*.out",
    "sunday_*.out", "baseline_*.out", "research_*.out",
    "advanced_*.out",
)
ANALYZER_SCRIPTS = (
    "mega_research.py", "hypotheses_9.py", "baseline_9.py",
    "research_analyzer.py", "sunday_reset_analysis.py",
    "advanced_research.py", "run_v2_analysis.py", "run_v3_analysis.py",
)

UPDATE_EVERY = timedelta(minutes=30)
POLL_TIMEOUT = 25

RUNNING = threading.Event()
RUNNING.set()


@dataclass(frozen=True)
class Batch:
    """Одна эксперимент-когорта: каталог, журнал, диапазон сценариев."""

    key: str
    title: str
    root: str
    log: str
    pid_file: str | None
    done_dir: str | None
    service: str | None
    total: int
    run_min: int
    run_max: int
    engine: str
    start_date: date
    total_days: int
    analysis_log: str | None
    analysis_status: str | None
    command: tuple[str, ...] = ()

    def path(self, *parts: str) -> str:
        return os.path.join(self.root, *parts)


V2 = Batch(
    key="v2",
    title="v2-corrected (Python)",
    root=os.path.join(DATA_ROOT, "v2-corrected"),
    log=os.path.join(DATA_ROOT, "v2-corrected", "batch.log"),
    pid_file=os.path.join(DATA_ROOT, "v2-corrected", "batch.pid"),
    done_dir=os.path.join(DATA_ROOT, "v2-corrected", "done"),
    service="automata-batch.service",
    total=54,
    run_min=1,
    run_max=54,
    engine="python",
    start_date=date(2024, 9, 1),
    total_days=1213,
    analysis_log=os.path.join(DATA_ROOT, "v2-corrected", "analysis.log"),
    analysis_status=os.path.join(
        DATA_ROOT, "v2-corrected", "analysis_status.json"),
)

V3 = Batch(
    key="v3",
    title="v3 Rust",
    root=os.path.join(DATA_ROOT, "v3"),
    log=os.path.join(DATA_ROOT, "v3", "batch.log"),
    pid_file=os.path.join(DATA_ROOT, "v3", "batch.pid"),
    done_dir=None,
    service=None,
    total=54,
    run_min=55,
    run_max=108,
    engine="rust",
    start_date=date(2024, 9, 1),
    total_days=1213,
    analysis_log=os.path.join(DATA_ROOT, "v3", "analysis", "analysis.log"),
    analysis_status=os.path.join(
        DATA_ROOT, "v3", "analysis", "analysis_status.json"),
    command=(
        os.path.join(ROOT, "rust", "target", "release", "automata-cli"),
        "batch",
        "--output-dir", "data/v3",
        "--days", "1213",
        "--jobs", "6",
        "--threads", "2",
        "--checkpoint-every", "30",
        "--clickhouse-required",
        "--no-csv",
    ),
)

BATCHES = (V2, V3)
BATCH_BY_KEY = {batch.key: batch for batch in BATCHES}
DEFAULT_BATCH_KEY = "v3"

WELCOME = (
    "<b>Бот мониторинга automata v2/v3</b>\n"
    "v2-corrected — замороженная Python-когорта, v3 — Rust-ядро.\n"
    "Активная когорта определяется автоматически.\n"
    "Команды: /status /progress /logs /analysis_logs /restart /stop "
    "/clean_restart\n"
    "Явная когорта: /status v3, /logs v2, /progress v3 и т.п."
)


def log(message):
    stamp = datetime.now().strftime("%H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


# ---------------------------------------------------------------------------
# Telegram API
# ---------------------------------------------------------------------------

def load_env_file(path):
    """Минимальный парсер .env без внешних зависимостей."""
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip("\"'")
            if key and key not in os.environ:
                os.environ[key] = value


def api_call(token, method, payload=None, timeout=35):
    """Вызвать метод Telegram Bot API. Токен никогда не логируется."""
    url = f"https://api.telegram.org/bot{token}/{method}"
    data = urllib.parse.urlencode(payload or {}, doseq=True).encode("utf-8")
    request = urllib.request.Request(url, data=data)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8", errors="replace")
        result = json.loads(raw)
        if not result.get("ok"):
            log(f"[telegram] {method}: {result.get('description', 'unknown error')}")
        return result
    except TimeoutError:
        # Штатный таймаут длинного getUpdates — не ошибка.
        if method != "getUpdates":
            log(f"[telegram] {method}: таймаут")
        return None
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read().decode("utf-8", errors="replace")
        except Exception:  # pylint: disable=broad-exception-caught
            body = ""
        log(f"[telegram] {method}: HTTP {exc.code}: {body[:300]}")
    except urllib.error.URLError as exc:
        log(f"[telegram] {method}: сеть: {exc.reason}")
    except Exception as exc:  # pylint: disable=broad-exception-caught
        safe = str(exc).replace(token, "***")[:300]
        log(f"[telegram] {method}: {type(exc).__name__}: {safe}")
    return None


def split_text(text, limit):
    """Разбить текст по строкам, не превышая лимит Telegram."""
    chunks = []
    current = ""
    for line in text.splitlines(keepends=True):
        while len(line) > limit:
            if current:
                chunks.append(current)
                current = ""
            chunks.append(line[:limit])
            line = line[limit:]
        if current and len(current) + len(line) > limit:
            chunks.append(current)
            current = ""
        current += line
    if current:
        chunks.append(current)
    return chunks or [""]


def send_message(token, chat_id, text, reply_markup=None, parse_mode=None):
    text = text or " "
    chunks = split_text(text, 4000)
    for index, chunk in enumerate(chunks):
        payload = {
            "chat_id": chat_id,
            "text": chunk,
            "disable_web_page_preview": "true",
        }
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if reply_markup is not None and index == 0:
            payload["reply_markup"] = json.dumps(
                reply_markup, ensure_ascii=False)
        api_call(token, "sendMessage", payload)
    return True


def send_preformatted(token, chat_id, title, content):
    send_message(token, chat_id, title)
    for chunk in split_text(content, 3500):
        send_message(
            token, chat_id,
            f"<pre>{html.escape(chunk)}</pre>",
            parse_mode="HTML",
        )


def main_keyboard():
    return {
        "keyboard": [
            [{"text": "📊 Статус"}, {"text": "📈 Прогресс"}],
            [{"text": "🖥 Ресурсы"}, {"text": "📜 Логи"}],
            [{"text": "🧪 Логи анализа"}],
            [{"text": "🚀 Перезапустить"}, {"text": "⏹ Остановить"}],
        ],
        "resize_keyboard": True,
        "is_persistent": True,
    }


def confirm_clean_keyboard(batch_key):
    return {
        "inline_keyboard": [[
            {"text": "Да, сбросить всё", "callback_data": f"clean:{batch_key}:yes"},
            {"text": "Отмена", "callback_data": f"clean:{batch_key}:no"},
        ]]
    }


def confirm_action_keyboard(action, batch_key):
    """Подтверждение опасного действия: restart или stop."""
    return {
        "inline_keyboard": [[
            {"text": "Да, подтверждаю",
             "callback_data": f"confirm:{action}:{batch_key}:yes"},
            {"text": "Отмена",
             "callback_data": f"confirm:{action}:{batch_key}:no"},
        ]]
    }


# ---------------------------------------------------------------------------
# Когорты, манифесты и процессы
# ---------------------------------------------------------------------------

def active_batch():
    """Когорта, которую бот считает основной прямо сейчас."""
    running = [batch for batch in BATCHES if batch_alive(batch)]
    if running:
        return max(running, key=lambda batch: _mtime(batch.log))
    for batch in BATCHES:
        if batch_done(batch) < batch.total and os.path.exists(batch.root):
            return batch
    return BATCH_BY_KEY[DEFAULT_BATCH_KEY]


def batch_from_arg(arg):
    if arg is None:
        return active_batch()
    return BATCH_BY_KEY.get(arg.lower())


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


def systemctl(*args, timeout=30):
    try:
        return subprocess.run(
            ["systemctl", "--user", *args],
            capture_output=True, text=True, timeout=timeout,
        )
    except Exception as exc:  # pylint: disable=broad-exception-caught
        log(f"[systemctl] {' '.join(args)}: {type(exc).__name__}: {exc}")
        return None


def service_state(batch):
    if not batch.service:
        return {}
    result = systemctl(
        "show", batch.service, "--no-pager",
        "-p", "ActiveState", "-p", "SubState",
        "-p", "MainPID", "-p", "ActiveEnterTimestamp",
    )
    state = {}
    if result and result.returncode == 0:
        for line in result.stdout.splitlines():
            if "=" in line:
                key, value = line.split("=", 1)
                state[key] = value
    return state


def service_active(state):
    return state.get("ActiveState") in ("active", "activating", "reloading")


def service_elapsed_seconds(state):
    """Сколько работает unit.

    ActiveEnterTimestampMonotonic нельзя сравнивать с /proc/uptime:
    CLOCK_MONOTONIC не учитывает suspend, а uptime учитывает. Поэтому
    разбираем человекочитаемый ActiveEnterTimestamp в локальном времени.
    """
    stamp = (state.get("ActiveEnterTimestamp") or "").strip()
    parts = stamp.split()
    if len(parts) < 3:
        return 0
    try:
        started = datetime.strptime(
            f"{parts[1]} {parts[2]}", "%Y-%m-%d %H:%M:%S")
        return max(0, int((datetime.now() - started).total_seconds()))
    except ValueError:
        return 0


def process_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except (ProcessLookupError, ValueError, OverflowError):
        return False
    except PermissionError:
        return True


def process_elapsed_seconds(pid):
    try:
        result = subprocess.run(
            ["ps", "-p", str(pid), "-o", "etimes="],
            capture_output=True, text=True, timeout=10,
        )
        return max(0, int(result.stdout.strip() or 0))
    except (ValueError, subprocess.SubprocessError):
        return 0


def _process_table():
    try:
        result = subprocess.run(
            ["ps", "-eo", "pid=,args="],
            capture_output=True, text=True, timeout=10,
        )
    except Exception as exc:  # pylint: disable=broad-exception-caught
        log(f"[ps] {type(exc).__name__}: {exc}")
        return []
    rows = []
    for line in result.stdout.splitlines():
        pid_text, _, args = line.strip().partition(" ")
        if not pid_text.isdigit() or not args:
            continue
        rows.append((int(pid_text), args))
    return rows


def rust_batch_pids(batch):
    """PID процессов ``automata-cli batch``, пишущих в каталог когорты."""
    pids = []
    for pid, args in _process_table():
        if "automata-cli" not in args:
            continue
        try:
            argv = shlex.split(args)
        except ValueError:
            continue
        if len(argv) < 2 or os.path.basename(argv[0]) != "automata-cli":
            continue
        if argv[1] != "batch":
            continue
        output = None
        for index, arg in enumerate(argv):
            if arg == "--output-dir" and index + 1 < len(argv):
                output = argv[index + 1]
            elif arg.startswith("--output-dir="):
                output = arg.split("=", 1)[1]
        if not output:
            continue
        try:
            cwd = os.readlink(f"/proc/{pid}/cwd")
        except OSError:
            cwd = ROOT
        root = output if os.path.isabs(output) else os.path.join(cwd, output)
        if os.path.normpath(root) == os.path.normpath(batch.root):
            pids.append(pid)
    return pids


def read_pid(batch):
    if not batch.pid_file:
        return None
    try:
        with open(batch.pid_file, "r", encoding="utf-8") as handle:
            pid = int(handle.read().strip())
    except (OSError, ValueError):
        return None
    return pid if process_alive(pid) else None


def batch_pid(batch):
    if batch.service:
        pid = int(service_state(batch).get("MainPID") or 0)
        if pid:
            return pid
    pid = read_pid(batch)
    if pid:
        return pid
    if batch.engine == "rust":
        pids = rust_batch_pids(batch)
        return pids[0] if pids else None
    return None


def batch_alive(batch):
    if batch.service:
        return service_active(service_state(batch))
    return bool(rust_batch_pids(batch))


def format_duration(seconds):
    seconds = max(0, int(seconds))
    days, rem = divmod(seconds, 86400)
    hours, rem = divmod(rem, 3600)
    minutes, _ = divmod(rem, 60)
    parts = []
    if days:
        parts.append(f"{days}д")
    if hours or days:
        parts.append(f"{hours}ч")
    parts.append(f"{minutes}м")
    return " ".join(parts)


def read_manifest(path):
    fields = {}
    try:
        with open(path, "r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                fields[key.strip()] = value.strip()
    except OSError:
        return None
    return fields


def manifest_summary(batch):
    """Сводка по манифестам Rust-прогонов (для v2 — пустая)."""
    summary = {
        "completed": 0,
        "failed": [],
        "running": [],
        "pending": 0,
        "manifests": [],
    }
    if batch.engine != "rust":
        return summary
    for path in sorted(glob.glob(os.path.join(batch.root, "Run*", "manifest.txt"))):
        fields = read_manifest(path)
        if fields is None:
            continue
        fields["_path"] = path
        summary["manifests"].append(fields)
        status = fields.get("status", "")
        if status == "completed":
            summary["completed"] += 1
        elif status == "failed":
            summary["failed"].append(fields)
        elif status == "running":
            summary["running"].append(fields)
        elif status == "pending":
            summary["pending"] += 1
    return summary


def manifest_failures(batch):
    return [
        f"{item.get('run_name', item.get('scenario_name', '?'))}: "
        f"день {item.get('days_completed', '?')}/{batch.total_days}"
        for item in manifest_summary(batch)["failed"]
    ]


def latest_manifest(batch, running_only=False):
    summary = manifest_summary(batch)
    items = summary["running"] if running_only else summary["manifests"]
    if not items:
        return None
    return max(
        items,
        key=lambda item: int(item.get("updated_unix", 0) or 0),
    )


def batch_jobs(batch):
    """Сколько сценариев batch выполняет одновременно (``--jobs``)."""
    if batch.engine != "rust":
        return 1
    for pid in rust_batch_pids(batch):
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as handle:
                argv = [
                    part.decode("utf-8", "replace")
                    for part in handle.read().split(b"\0")
                    if part
                ]
        except OSError:
            continue
        for index, arg in enumerate(argv):
            value = None
            if arg == "--jobs" and index + 1 < len(argv):
                value = argv[index + 1]
            elif arg.startswith("--jobs="):
                value = arg.split("=", 1)[1]
            if value is not None:
                try:
                    return max(1, int(value))
                except ValueError:
                    pass
    return max(1, len(manifest_summary(batch)["running"]))


def batch_done(batch):
    if batch.engine == "python":
        if not batch.done_dir or not os.path.isdir(batch.done_dir):
            return 0
        return len([
            name for name in os.listdir(batch.done_dir)
            if name.endswith(".done")
        ])
    return manifest_summary(batch)["completed"]


def batch_day(batch):
    """Сколько дней уже прожито в текущем/последнем прогоне."""
    if batch.engine == "rust":
        current = latest_manifest(batch, running_only=True) or latest_manifest(batch)
        if current is None:
            return 0
        return int(current.get("days_completed", 0) or 0)
    rows = ch_query(batch, f"""
        SELECT max(s.day_id)
        FROM agent_states s
        JOIN simulation_runs r ON s.run_id = r.run_id
        WHERE {cohort_predicate(batch, 'r')}
    """)
    if rows and rows[0][0] is not None:
        return int(rows[0][0]) + 1
    return 0


# ---------------------------------------------------------------------------
# ClickHouse
# ---------------------------------------------------------------------------

def cohort_predicate(batch, alias=""):
    """SQL-фильтр по номеру сценария: v2 = 1..54, v3 = 55..108."""
    prefix = f"{alias}." if alias else ""
    return (
        f"toUInt32OrZero(extract({prefix}scenario_name, '^Run([0-9]+)')) "
        f"BETWEEN {batch.run_min} AND {batch.run_max}"
    )


def clickhouse_client():
    try:
        import clickhouse_connect
        return clickhouse_connect.get_client(
            host=os.getenv("CLICKHOUSE_HOST", "localhost"),
            port=int(os.getenv("CLICKHOUSE_PORT", "8123")),
            username=os.getenv("CLICKHOUSE_USER", "default"),
            password=os.getenv("CLICKHOUSE_PASSWORD", ""),
            secure=os.getenv("CLICKHOUSE_SECURE", "False").lower()
            in ("true", "1", "yes"),
        )
    except Exception as exc:  # pylint: disable=broad-exception-caught
        log(f"[clickhouse] {type(exc).__name__}: {exc}")
        return None


def ch_query(batch, sql):
    client = clickhouse_client()
    if client is None:
        return None
    try:
        return client.query(sql).result_rows
    except Exception as exc:  # pylint: disable=broad-exception-caught
        log(f"[clickhouse/{batch.key}] запрос не выполнен: "
            f"{type(exc).__name__}: {exc}")
        return None
    finally:
        try:
            client.close()
        except Exception:  # pylint: disable=broad-exception-caught
            pass


def db_summary():
    rows = ch_query(V3, (
        "SELECT sum(rows), formatReadableSize(sum(bytes_on_disk)) "
        "FROM system.parts WHERE active AND database = 'default'"
    ))
    if not rows or rows[0][0] is None:
        return ""
    count = f"{int(rows[0][0]):,}".replace(",", " ")
    return f"{count} строк, {rows[0][1]}"


def progress_rows(batch):
    if batch.engine == "rust":
        rows = []
        for item in sorted(
            manifest_summary(batch)["manifests"],
            key=lambda item: int(item.get("run_number", 0) or 0),
        ):
            rows.append((
                item.get("scenario_name", item.get("run_name", "?")),
                int(item.get("days_completed", 0) or 0),
                item.get("status", "?"),
            ))
        return rows
    return ch_query(batch, f"""
        SELECT r.scenario_name, max(s.day_id) AS day
        FROM agent_states s
        JOIN simulation_runs r ON s.run_id = r.run_id
        WHERE {cohort_predicate(batch, 'r')}
        GROUP BY r.scenario_name
        ORDER BY r.scenario_name
    """)


def simulation_date(batch, day_id):
    if batch.engine != "rust":
        return None
    rows = ch_query(batch, (
        "SELECT any(date) FROM simulation_days "
        f"WHERE day_id = {int(day_id)}"
    ))
    if rows and rows[0][0] is not None:
        return rows[0][0]
    return None


def timing_summary(batch):
    """Средняя скорость завершённых прогонов и грубая оценка остатка."""
    done = batch_done(batch)
    remaining = max(0, batch.total - done)
    if batch.engine == "rust":
        times = [
            float(item.get("wall_seconds", 0) or 0)
            for item in manifest_summary(batch)["manifests"]
            if item.get("status") == "completed"
            and float(item.get("wall_seconds", 0) or 0) > 0
        ]
        if not times:
            return None
        wall = sum(times) / len(times)
        jobs = batch_jobs(batch)
        effective = min(jobs, max(1, remaining))
        eta = remaining * wall / effective
        parallel = (
            f"\nПараллельно: <b>{effective}</b>"
            + (f" из {jobs}" if effective < jobs else "")
            + " сценариев"
            if effective > 1
            else ""
        )
        return (
            f"Среднее время: <b>{wall / 60:.1f} мин</b> на прогон"
            f"{parallel}"
            f"\nОсталось: {remaining}, оценка: <b>{format_duration(eta)}</b>"
        )

    exists = ch_query(batch, (
        "SELECT count() FROM system.tables "
        "WHERE database = 'default' AND name = 'run_timings'"
    ))
    if not exists or not exists[0][0]:
        return None
    rows = ch_query(batch, f"""
        SELECT count(), avg(t.wall_seconds), avg(t.simulation_seconds),
               avg(t.interactions)
        FROM run_timings t
        WHERE t.implementation = 'python-v2' AND t.status = 'ok'
          AND t.run_id IN (
              SELECT run_id FROM simulation_runs
              WHERE {cohort_predicate(batch)}
          )
    """)
    if not rows or not rows[0][0]:
        return None
    count, wall, simulation, interactions = rows[0]
    count = int(count or 0)
    wall = float(wall or 0.0)
    simulation = float(simulation or 0.0)
    interactions = float(interactions or 0.0)
    if count <= 0 or wall <= 0:
        return None
    return (
        f"Среднее время: <b>{wall / 60:.1f} мин</b> "
        f"(симуляция {simulation / 60:.1f} мин, "
        f"{interactions / 1e6:.1f} млн контактов)"
        f"\nОсталось: {remaining}, оценка: "
        f"<b>{format_duration(remaining * wall)}</b>"
    )


# ---------------------------------------------------------------------------
# Ресурсы сервера
# ---------------------------------------------------------------------------

def read_cpu_times():
    stats = {}
    with open("/proc/stat", "r", encoding="utf-8") as handle:
        for line in handle:
            if not line.startswith("cpu"):
                continue
            parts = line.split()
            name = parts[0]
            values = [int(value) for value in parts[1:]]
            idle = values[3] + (values[4] if len(values) > 4 else 0)
            stats[name] = (sum(values), idle)
    return stats


def cpu_usage():
    if not os.path.exists("/proc/stat"):
        return None
    try:
        first = read_cpu_times()
        time.sleep(0.4)
        second = read_cpu_times()
    except Exception:  # pylint: disable=broad-exception-caught
        return None

    usage = {}
    for name, (total, idle) in first.items():
        if name not in second:
            continue
        total_delta = second[name][0] - total
        idle_delta = second[name][1] - idle
        if total_delta <= 0:
            usage[name] = 0.0
        else:
            usage[name] = max(
                0.0, min(100.0, 100.0 * (total_delta - idle_delta) / total_delta))
    return usage


def memory_info():
    if not os.path.exists("/proc/meminfo"):
        return None
    info = {}
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as handle:
            for line in handle:
                if ":" not in line:
                    continue
                key, value = line.split(":", 1)
                info[key] = int(value.strip().split()[0])
    except Exception:  # pylint: disable=broad-exception-caught
        return None

    total = info.get("MemTotal", 0)
    available = info.get("MemAvailable", info.get("MemFree", 0))
    used = max(0, total - available)
    swap_total = info.get("SwapTotal", 0)
    swap_free = info.get("SwapFree", 0)
    swap_used = max(0, swap_total - swap_free)
    return used, total, swap_used, swap_total


def disk_line(path):
    try:
        usage = shutil.disk_usage(path)
    except OSError:
        return None
    free_gb = usage.free / (1024 ** 3)
    total_gb = usage.total / (1024 ** 3)
    return f"  • <b>{html.escape(path)}</b>: {free_gb:.0f} ГБ свободно из {total_gb:.0f} ГБ"


def uptime_seconds():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as handle:
            return float(handle.read().split()[0])
    except Exception:  # pylint: disable=broad-exception-caught
        return 0


def max_temperature():
    base = "/sys/class/thermal"
    if not os.path.isdir(base):
        return None
    values = []
    for name in os.listdir(base):
        if not name.startswith("thermal_zone"):
            continue
        path = os.path.join(base, name, "temp")
        try:
            with open(path, "r", encoding="utf-8") as handle:
                value = float(handle.read().strip())
            if value > 1000:
                value /= 1000.0
            if -40 < value < 150:
                values.append(value)
        except (OSError, ValueError):
            continue
    return max(values) if values else None


def top_processes(limit=5):
    try:
        result = subprocess.run(
            ["ps", "-eo", "pid,pcpu,pmem,comm", "--sort=-pcpu"],
            capture_output=True, text=True, timeout=10,
        )
    except Exception:  # pylint: disable=broad-exception-caught
        return []
    return result.stdout.splitlines()[:limit + 1]


def worker_count():
    try:
        result = subprocess.run(
            ["ps", "-eo", "args"], capture_output=True, text=True, timeout=10)
        return sum(
            1 for line in result.stdout.splitlines()
            if "main.py --university" in line
        )
    except Exception:  # pylint: disable=broad-exception-caught
        return 0


# ---------------------------------------------------------------------------
# Логи и ошибки
# ---------------------------------------------------------------------------

def tail_file(path, max_bytes=20000):
    if not os.path.exists(path):
        return ""
    try:
        with open(path, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            size = handle.tell()
            handle.seek(max(0, size - max_bytes))
            return handle.read().decode("utf-8", errors="replace")
    except OSError:
        return ""


def failure_lines(batch):
    content = tail_file(batch.log)
    # v3 failures are authoritative in the run manifests; the batch log keeps
    # historical warnings about runs that may already have been retried.
    markers = ("panicked at",) if batch.engine == "rust" else ("[fail]",)
    return [
        line.rstrip() for line in content.splitlines()
        if any(marker in line for marker in markers)
    ]


def latest_analyzer_log(batch):
    """Самый свежий лог анализатора выбранной когорты."""
    candidates = []
    if batch.analysis_log and os.path.isfile(batch.analysis_log):
        candidates.append(batch.analysis_log)
    for pattern in ANALYZER_LOG_GLOBS:
        for path in glob.glob(os.path.join(batch.root, pattern)):
            if os.path.isfile(path):
                candidates.append(path)
    if not candidates:
        return None
    return max(candidates, key=_mtime)


def analyzer_logs_text(batch):
    path = latest_analyzer_log(batch)
    if not path:
        return f"Логи анализаторов не найдены в {batch.root}."
    content = tail_file(path, max_bytes=40000)
    if not content:
        return f"Файл {os.path.basename(path)} пуст."
    return f"Файл: {os.path.basename(path)}\n{content[-3500:]}"


def analyzer_processes(batch):
    """Запущенные процессы анализаторов выбранной когорты."""
    found = []
    for pid, args in _process_table():
        if not any(name in args for name in ANALYZER_SCRIPTS):
            continue
        if "tg_batch_watcher.py" in args or "ps -eo" in args:
            continue
        if not process_matches_batch(pid, batch):
            continue
        found.append(f"{pid} {args}")
    return found


def process_matches_batch(pid, batch):
    """Определить когорту анализатора по его окружению."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as handle:
            raw = handle.read().decode("utf-8", errors="replace")
    except OSError:
        return False
    values = dict(
        item.split("=", 1) for item in raw.split("\0") if "=" in item
    )
    cohort = values.get("AUTOMATA_COHORT")
    if cohort:
        return cohort == batch.key
    database = values.get("CLICKHOUSE_DATABASE", "")
    if database.startswith("automata_"):
        return database == f"automata_{batch.key}"
    return False


def analyzer_failure_lines(batch):
    """Traceback/падения в самом свежем логе анализатора."""
    path = latest_analyzer_log(batch)
    if not path:
        return []
    content = tail_file(path, max_bytes=200000)
    markers = ("Traceback (most recent call last)", "MemoryError", "Killed")
    return [
        line.rstrip() for line in content.splitlines()
        if any(marker in line for marker in markers)
    ]


def analysis_mtime(batch):
    if not batch.analysis_status:
        return 0.0
    return _mtime(batch.analysis_status)


def analysis_status_summary(batch):
    path = batch.analysis_status
    if not path or not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    steps = data.get("steps") or []
    ok = bool(data.get("ok"))
    lines = [
        f"Анализ: {'✅' if ok else '❌'} "
        f"{data.get('completed_runs', '?')}/{data.get('expected_runs', '?')} прогонов"
    ]
    for step in steps[-5:]:
        if not isinstance(step, dict):
            continue
        mark = "✅" if step.get("ok") else "❌"
        lines.append(
            f"  • {step.get('step', '?')}: {mark} "
            f"{int(float(step.get('elapsed_seconds', 0) or 0))} с")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Тексты сообщений
# ---------------------------------------------------------------------------

def batch_line(batch):
    done = batch_done(batch)
    alive = batch_alive(batch)
    if alive:
        icon = "🟢"
    elif done >= batch.total:
        icon = "✅"
    else:
        icon = "🔴"
    parts = [
        f"{icon} <b>{html.escape(batch.title)}</b>: {done}/{batch.total}",
    ]
    if batch.engine == "rust":
        current = latest_manifest(batch, running_only=True) or latest_manifest(batch)
        if current:
            parts.append(
                f"{html.escape(str(current.get('run_name', '?')))} · "
                f"день {current.get('days_completed', '?')}/{batch.total_days}")
        failed = manifest_summary(batch)["failed"]
        if failed:
            parts.append(f"❌ {len(failed)}")
    else:
        day = batch_day(batch)
        if day:
            parts.append(f"день {day}/{batch.total_days}")
    return " · ".join(parts)


def batch_details(batch):
    lines = []
    if batch.service:
        state = service_state(batch)
        active = service_active(state)
        lines.append(
            f"Сервис: {'🟢' if active else '🔴'} "
            f"{html.escape(state.get('ActiveState', 'не запущен'))}"
            f"/{html.escape(state.get('SubState', '?'))}")
        pid = state.get("MainPID", "0")
        if active:
            lines.append(
                f"PID: <code>{html.escape(pid)}</code>, "
                f"воркеров: {worker_count()}")
            elapsed = service_elapsed_seconds(state)
            if elapsed:
                lines.append(f"В работе: {format_duration(elapsed)}")
    else:
        pids = rust_batch_pids(batch)
        if pids:
            lines.append(
                f"Процесс: 🟢 PID <code>{pids[0]}</code>, "
                f"{format_duration(process_elapsed_seconds(pids[0]))}")
        else:
            lines.append("Процесс: 🔴 не запущен")

    done = batch_done(batch)
    lines.append(f"Готово сценариев: <b>{done}/{batch.total}</b>")
    summary = manifest_summary(batch)
    if summary["failed"]:
        names = ", ".join(
            html.escape(str(item.get("run_name", "?")))
            for item in summary["failed"][:5]
        )
        lines.append(f"❌ Упало: <b>{len(summary['failed'])}</b> ({names})")
    if summary["running"]:
        names = ", ".join(
            html.escape(str(item.get("run_name", "?")))
            for item in summary["running"][:4]
        )
        extra = len(summary["running"]) - 4
        if extra > 0:
            names += f" и ещё {extra}"
        lines.append(f"▶️ Сейчас: {names}")

    day = batch_day(batch)
    if day:
        suffix = ""
        label = f"{day}"
        if batch.engine == "rust":
            running_days = [
                int(item.get("days_completed", 0) or 0)
                for item in summary["running"]
            ]
            if running_days:
                low, high = min(running_days), max(running_days)
                label = f"{low}" if low == high else f"{low}–{high}"
                day = low
            real = simulation_date(batch, max(0, day - 1))
            if real is not None:
                suffix = f" ({real})"
        else:
            sim_date = batch.start_date + timedelta(days=max(0, day - 1))
            suffix = f" ({sim_date.strftime('%d.%m.%Y')})"
        lines.append(
            f"{'Текущие дни' if '–' in label else 'Текущий день'}: "
            f"<b>{label}/{batch.total_days}</b>{suffix}"
        )

    timing = timing_summary(batch)
    if timing:
        lines.append(timing)

    summary_db = db_summary()
    if summary_db:
        lines.append(f"База (default): {summary_db}")

    disk = disk_line(EXTERNAL_DISK)
    if disk:
        lines.append(disk)

    analyzers = analyzer_processes(batch)
    if analyzers:
        lines.append(f"Анализаторы: 🟢 {len(analyzers)} процесс(ов)")
    else:
        lines.append("Анализаторы: ⚪ не запущены")
    latest_log = latest_analyzer_log(batch)
    if latest_log:
        stamp = datetime.fromtimestamp(_mtime(latest_log)).strftime("%d.%m %H:%M")
        lines.append(
            f"Лог анализа: <code>{html.escape(os.path.basename(latest_log))}</code>"
            f" ({stamp})")
    analysis = analysis_status_summary(batch)
    if analysis:
        lines.append(analysis)

    failures = failure_lines(batch)
    lines.append(f"Ошибок в логе: {len(failures)}")
    analyzer_failures = analyzer_failure_lines(batch)
    if analyzer_failures:
        lines.append(
            f"⚠️ Traceback в логе анализа: {len(analyzer_failures)}")
    if failures:
        lines.append("Последние ошибки:")
        for failure in failures[-5:]:
            lines.append(f"<code>{html.escape(failure[:200])}</code>")
    return lines


def status_text(batch=None):
    if batch is not None:
        return "\n".join(
            [f"<b>📊 Статус: {html.escape(batch.title)}</b>"]
            + batch_details(batch)
        )

    lines = ["<b>📊 Статус прогонов</b>", ""]
    for item in BATCHES:
        lines.append(batch_line(item))
    active = active_batch()
    lines.extend([
        "",
        f"<b>Подробно: {html.escape(active.title)}</b>",
    ])
    lines.extend(batch_details(active))
    return "\n".join(lines)


def progress_text(batch=None):
    if batch is None:
        active = active_batch()
        lines = ["📈 Прогресс", ""]
        for item in BATCHES:
            lines.append(batch_line(item).replace("<b>", "").replace("</b>", ""))
        lines.extend(["", f"Сценарии {active.title}:"])
        lines.extend(progress_lines(active))
        return "\n".join(lines)
    return "\n".join(
        [f"📈 Прогресс: {batch.title}",
         f"Готово: {batch_done(batch)}/{batch.total}"]
        + progress_lines(batch)
    )


def progress_lines(batch):
    rows = progress_rows(batch)
    if rows is None:
        return ["⚠️ Не удалось прочитать прогресс из ClickHouse."]
    if not rows:
        return ["Пока нет данных."]
    lines = []
    for row in rows:
        name, day = row[0], int(row[1] or 0)
        status = row[2] if len(row) > 2 else ""
        if batch.engine == "rust":
            mark = {
                "completed": "✅", "running": "🟢",
                "failed": "❌", "pending": "⚪",
            }.get(status, "•")
            lines.append(
                f"{mark} {name}: {day}/{batch.total_days}")
        else:
            sim_date = batch.start_date + timedelta(days=day)
            lines.append(
                f"{name}: день {day + 1}/{batch.total_days} "
                f"({sim_date.strftime('%d.%m.%Y')})")
    return lines


def progress_snapshot(batch):
    parts = [f"📈 {batch.title}: {batch_done(batch)}/{batch.total}"]
    if batch.engine == "rust":
        current = latest_manifest(batch, running_only=True)
        if current:
            parts.append(
                f"{current.get('run_name', '?')} — "
                f"день {current.get('days_completed', '?')}/{batch.total_days}")
    else:
        day = batch_day(batch)
        if day:
            parts.append(f"день {day}/{batch.total_days}")
    return " · ".join(parts)


def resources_text():
    lines = ["<b>🖥 Ресурсы сервера</b>"]

    usage = cpu_usage()
    if usage:
        total = usage.get("cpu")
        cores = [
            f"{index}:{value:.0f}%"
            for name, value in usage.items()
            if name != "cpu"
            for index in [int(name[3:])]
        ]
        lines.append(f"CPU: <b>{total:.0f}%</b>")
        if cores:
            lines.append(f"Ядра: <code>{' '.join(cores)}</code>")
    else:
        lines.append("CPU: данные недоступны")

    try:
        load = os.getloadavg()
        lines.append(f"Load average: {load[0]:.2f} {load[1]:.2f} {load[2]:.2f}")
    except OSError:
        pass

    memory = memory_info()
    if memory:
        used, total, swap_used, swap_total = memory
        lines.append(
            f"RAM: <b>{100 * used / total:.0f}%</b> "
            f"({used // 1024} МБ / {total // 1024} МБ)")
        if swap_total:
            lines.append(
                f"Swap: <b>{100 * swap_used / swap_total:.0f}%</b> "
                f"({swap_used // 1024} МБ / {swap_total // 1024} МБ)")
        else:
            lines.append("Swap: не подключён")

    uptime = uptime_seconds()
    if uptime:
        lines.append(f"Uptime: {format_duration(uptime)}")

    for path in ("/", EXTERNAL_DISK):
        line = disk_line(path)
        if line:
            lines.append(line)

    temperature = max_temperature()
    if temperature is not None:
        lines.append(f"Температура (max thermal zone): {temperature:.0f} °C")

    lines.append(f"Python-воркеров: {worker_count()}")
    pids = rust_batch_pids(V3)
    if pids:
        lines.append(
            f"Rust batch: 🟢 PID <code>{pids[0]}</code>, "
            f"{format_duration(process_elapsed_seconds(pids[0]))}")
    else:
        lines.append("Rust batch: ⚪ не запущен")
    processes = top_processes()
    if processes:
        lines.append("Топ процессов:")
        for line in processes:
            lines.append(f"<code>{html.escape(line[:160])}</code>")
    return "\n".join(lines)


def logs_text(batch):
    content = tail_file(batch.log)
    if not content:
        return f"Файл {os.path.basename(batch.log)} не найден или пуст."
    return content[-3500:]


def watcher_logs_text():
    content = tail_file(os.path.join(V2.root, "tg-watcher.log"))
    if not content:
        return "Файл tg-watcher.log не найден или пуст."
    return content[-3500:]


# ---------------------------------------------------------------------------
# Действия
# ---------------------------------------------------------------------------

def stop_batch(batch):
    if batch.service:
        result = systemctl("stop", batch.service, timeout=60)
        time.sleep(2)
        state = service_state(batch)
        text = (
            f"⏹ {html.escape(batch.title)}: "
            f"<b>{html.escape(state.get('ActiveState', 'unknown'))}</b>"
        )
        if result is not None and result.returncode != 0:
            detail = (result.stderr or result.stdout).strip()
            if detail:
                text += f"\n<code>{html.escape(detail[:500])}</code>"
        return text

    pids = rust_batch_pids(batch)
    if not pids:
        return f"⏹ {html.escape(batch.title)}: процесс не найден."
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    deadline = time.time() + 30
    while time.time() < deadline:
        if not any(process_alive(pid) for pid in pids):
            break
        time.sleep(1)
    still = [pid for pid in pids if process_alive(pid)]
    for pid in still:
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    if still:
        return (
            f"⏹ {html.escape(batch.title)}: остановлен принудительно "
            f"(PID {', '.join(map(str, still))}).")
    return (
        f"⏹ {html.escape(batch.title)}: остановлен "
        f"(PID {', '.join(map(str, pids))}). "
        "Следующий запуск продолжит с чекпоинта.")


def start_batch(batch):
    if batch.engine != "rust" or not batch.command:
        return f"▶️ {html.escape(batch.title)}: запуск не настроен."
    if rust_batch_pids(batch):
        return f"▶️ {html.escape(batch.title)}: уже запущен."
    os.makedirs(batch.root, exist_ok=True)
    with open(batch.log, "ab") as log_handle:
        process = subprocess.Popen(
            list(batch.command),
            cwd=ROOT,
            stdin=subprocess.DEVNULL,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    if batch.pid_file:
        try:
            with open(batch.pid_file, "w", encoding="utf-8") as handle:
                handle.write(str(process.pid))
        except OSError:
            pass
    time.sleep(2)
    if process.poll() is not None:
        return (
            f"❌ {html.escape(batch.title)}: процесс завершился сразу "
            f"(код {process.returncode}). Смотри лог.")
    return (
        f"🚀 {html.escape(batch.title)}: запущен "
        f"PID <code>{process.pid}</code>.")


def restart_batch(batch):
    if batch.service:
        result = systemctl("restart", batch.service, timeout=60)
        time.sleep(3)
        state = service_state(batch)
        status = state.get("ActiveState", "unknown")
        text = (
            f"🚀 Перезапуск {html.escape(batch.title)}: "
            f"<b>{html.escape(status)}</b>")
        if result is not None and result.returncode != 0:
            detail = (result.stderr or result.stdout).strip()
            if detail:
                text += f"\n<code>{html.escape(detail[:500])}</code>"
        return text

    stopped = stop_batch(batch)
    started = start_batch(batch)
    return stopped + "\n" + started


def delete_cohort_rows(batch):
    """Удалить из ClickHouse только строки выбранной когорты."""
    client = clickhouse_client()
    if client is None:
        return "ClickHouse недоступен, строки не удалены."
    try:
        rows = client.query(
            "SELECT run_id FROM simulation_runs "
            f"WHERE {cohort_predicate(batch)}"
        ).result_rows
        run_ids = [str(row[0]) for row in rows]
        if not run_ids:
            return "В ClickHouse нет строк этой когорты."
        quoted = ",".join(f"'{run_id}'" for run_id in run_ids)
        errors = []
        for table in (
            "interactions", "agent_states", "agent_relations",
            "agent_registry", "run_timings", "simulation_days",
        ):
            try:
                client.command(
                    f"ALTER TABLE {table} DELETE WHERE run_id IN ({quoted}) "
                    "SETTINGS mutations_sync=1"
                )
            except Exception as exc:  # pylint: disable=broad-exception-caught
                errors.append(f"{table}: {exc}")
        try:
            client.command(
                "ALTER TABLE simulation_runs DELETE "
                f"WHERE run_id IN ({quoted}) SETTINGS mutations_sync=1"
            )
        except Exception as exc:  # pylint: disable=broad-exception-caught
            errors.append(f"simulation_runs: {exc}")
        text = f"Удалено прогонов: {len(run_ids)}."
        if errors:
            text += "\nОшибки: " + html.escape("; ".join(errors)[:500])
        return text
    except Exception as exc:  # pylint: disable=broad-exception-caught
        return f"Ошибка очистки ClickHouse: {html.escape(str(exc))}"
    finally:
        try:
            client.close()
        except Exception:  # pylint: disable=broad-exception-caught
            pass


def clean_restart(batch):
    if batch.key == "v2":
        return (
            "⛔ Чистый перезапуск v2-corrected отключён: когорта "
            "заморожена, её данные нельзя перезаписывать.")
    if not batch.command:
        return f"⛔ {html.escape(batch.title)}: очистка не настроена."

    lines = [f"🧹 <b>Чистый перезапуск {html.escape(batch.title)}</b>"]
    lines.append(stop_batch(batch))
    lines.append(delete_cohort_rows(batch))

    removed = 0
    for path in glob.glob(os.path.join(batch.root, "Run*")):
        try:
            shutil.rmtree(path)
            removed += 1
        except OSError:
            pass
    for name in ("batch.log", "batch.txt", "batch.pid"):
        try:
            path = os.path.join(batch.root, name)
            if os.path.exists(path):
                os.remove(path)
                removed += 1
        except OSError:
            pass
    lines.append(f"Удалено каталогов/файлов: {removed}.")
    lines.append(start_batch(batch))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Обработка команд
# ---------------------------------------------------------------------------

def send_status(token, chat_id, batch=None):
    send_message(
        token, chat_id, status_text(batch),
        reply_markup=main_keyboard(), parse_mode="HTML")


def send_progress(token, chat_id, batch=None):
    send_message(
        token, chat_id, progress_text(batch), reply_markup=main_keyboard())


def send_resources(token, chat_id):
    send_message(
        token, chat_id, resources_text(),
        reply_markup=main_keyboard(), parse_mode="HTML")


def send_logs(token, chat_id, batch):
    send_preformatted(
        token, chat_id,
        f"📜 {batch.title}: последние строки batch.log:",
        logs_text(batch))


def send_watcher_logs(token, chat_id):
    send_preformatted(
        token, chat_id, "📜 Последние строки tg-watcher.log:",
        watcher_logs_text())


def send_analyzer_logs(token, chat_id, batch):
    send_preformatted(
        token, chat_id,
        f"🧪 {batch.title}: последние строки лога анализатора:",
        analyzer_logs_text(batch))


def ask_restart(token, chat_id, batch):
    send_message(
        token, chat_id,
        f"⚠️ <b>Перезапуск {html.escape(batch.title)}</b>\n"
        "Прогон будет остановлен и запущен заново. Незавершённый сценарий "
        "начнётся с последней контрольной точки, поэтому его текущие "
        "данные могут быть потеряны.\n"
        "Подтвердить перезапуск?",
        reply_markup=confirm_action_keyboard("restart", batch.key),
        parse_mode="HTML")


def ask_stop(token, chat_id, batch):
    send_message(
        token, chat_id,
        f"⚠️ <b>Остановка {html.escape(batch.title)}</b>\n"
        "Прогон будет остановлен. Уже записанные данные сохранятся, "
        "следующий запуск продолжит с чекпоинта.\n"
        "Подтвердить остановку?",
        reply_markup=confirm_action_keyboard("stop", batch.key),
        parse_mode="HTML")


def ask_clean_restart(token, chat_id, batch):
    if batch.key == "v2":
        send_message(
            token, chat_id,
            "⛔ Чистый перезапуск v2-corrected отключён: когорта "
            "заморожена, её данные нельзя перезаписывать.",
            reply_markup=main_keyboard())
        return
    send_message(
        token, chat_id,
        f"⚠️ <b>Чистый перезапуск {html.escape(batch.title)}</b>\n"
        "Будут остановлены процессы, удалены только строки этой когорты "
        "в ClickHouse и каталоги Run*. Затем batch начнётся заново.\n"
        "Это действие необратимо.",
        reply_markup=confirm_clean_keyboard(batch.key), parse_mode="HTML")


def handle_message(token, allowed_chat_id, message):
    chat_id = str(message.get("chat", {}).get("id", ""))
    if chat_id != str(allowed_chat_id):
        send_message(token, chat_id, "Доступ запрещён.")
        return

    text = (message.get("text") or "").strip()
    if text.startswith("/"):
        parts = text.split()
        command = parts[0].split("@")[0].lower()
        arg = parts[1].lower() if len(parts) > 1 else None
        batch = batch_from_arg(arg)
        if arg is not None and batch is None:
            send_message(
                token, chat_id,
                "Неизвестная когорта. Доступны: v2, v3.",
                reply_markup=main_keyboard())
            return
        if command in ("/start", "/help"):
            send_message(
                token, chat_id, WELCOME,
                reply_markup=main_keyboard(), parse_mode="HTML")
        elif command == "/status":
            send_status(token, chat_id, batch if arg else None)
        elif command == "/progress":
            send_progress(token, chat_id, batch if arg else None)
        elif command == "/resources":
            send_resources(token, chat_id)
        elif command == "/logs":
            send_logs(token, chat_id, batch or active_batch())
        elif command in ("/analysis_logs", "/analyzers"):
            send_analyzer_logs(token, chat_id, batch or active_batch())
        elif command == "/watcher_log":
            send_watcher_logs(token, chat_id)
        elif command == "/restart":
            ask_restart(token, chat_id, batch or active_batch())
        elif command == "/stop":
            ask_stop(token, chat_id, batch or active_batch())
        elif command == "/clean_restart":
            ask_clean_restart(token, chat_id, batch or active_batch())
        else:
            send_message(
                token, chat_id, "Неизвестная команда.\n" + WELCOME,
                reply_markup=main_keyboard(), parse_mode="HTML")
        return

    if text == "📊 Статус":
        send_status(token, chat_id)
    elif text == "📈 Прогресс":
        send_progress(token, chat_id)
    elif text == "🖥 Ресурсы":
        send_resources(token, chat_id)
    elif text == "📜 Логи":
        send_logs(token, chat_id, active_batch())
    elif text == "🧪 Логи анализа":
        send_analyzer_logs(token, chat_id, active_batch())
    elif text == "🚀 Перезапустить":
        ask_restart(token, chat_id, active_batch())
    elif text == "⏹ Остановить":
        ask_stop(token, chat_id, active_batch())
    elif text:
        send_message(
            token, chat_id, "Выбери кнопку ниже.",
            reply_markup=main_keyboard())


def handle_callback(token, allowed_chat_id, callback):
    chat_id = str(callback.get("message", {}).get("chat", {}).get("id", ""))
    callback_id = callback.get("id")
    if chat_id != str(allowed_chat_id):
        api_call(token, "answerCallbackQuery", {
            "callback_query_id": callback_id,
            "text": "Доступ запрещён.",
        })
        return

    data = callback.get("data", "")
    if data.startswith("confirm:"):
        parts = data.split(":")
        if len(parts) == 3:
            _, action, answer = parts
            batch_key = None
        elif len(parts) == 4:
            _, action, batch_key, answer = parts
        else:
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
            })
            return
        batch = BATCH_BY_KEY.get(batch_key) if batch_key else active_batch()
        if batch is None:
            batch = active_batch()
        if answer == "no":
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Отменено",
            })
            send_message(
                token, chat_id, "Действие отменено.",
                reply_markup=main_keyboard())
            return
        if action == "restart":
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Перезапускаю...",
            })
            send_message(
                token, chat_id,
                f"⏳ Перезапускаю {html.escape(batch.title)}...")
            send_message(
                token, chat_id, restart_batch(batch),
                reply_markup=main_keyboard(), parse_mode="HTML")
        elif action == "stop":
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Останавливаю...",
            })
            send_message(
                token, chat_id,
                f"⏳ Останавливаю {html.escape(batch.title)}...")
            send_message(
                token, chat_id, stop_batch(batch),
                reply_markup=main_keyboard(), parse_mode="HTML")
        else:
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Неизвестное действие",
            })
        return

    if data.startswith("clean:"):
        parts = data.split(":")
        if len(parts) == 2:
            batch_key, answer = None, parts[1]
        elif len(parts) == 3:
            _, batch_key, answer = parts
        else:
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
            })
            return
        batch = BATCH_BY_KEY.get(batch_key) if batch_key else active_batch()
        if batch is None:
            batch = active_batch()
        if answer == "no":
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Отменено",
            })
            send_message(
                token, chat_id, "Сброс отменён.",
                reply_markup=main_keyboard())
        elif answer == "yes":
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
                "text": "Сбрасываю...",
            })
            send_message(
                token, chat_id,
                f"⏳ Останавливаю {html.escape(batch.title)} и чищу данные...")
            send_message(
                token, chat_id, clean_restart(batch),
                reply_markup=main_keyboard(), parse_mode="HTML")
        else:
            api_call(token, "answerCallbackQuery", {
                "callback_query_id": callback_id,
            })
        return

    api_call(token, "answerCallbackQuery", {
        "callback_query_id": callback_id,
    })


def handle_update(token, allowed_chat_id, update):
    if "message" in update:
        handle_message(token, allowed_chat_id, update["message"])
    elif "callback_query" in update:
        handle_callback(token, allowed_chat_id, update["callback_query"])


# ---------------------------------------------------------------------------
# Фоновые циклы
# ---------------------------------------------------------------------------

def prime_offset(token):
    response = api_call(token, "getUpdates", {
        "offset": -1,
        "timeout": 0,
        "limit": 1,
    }, timeout=15)
    if response and response.get("result"):
        return int(response["result"][-1]["update_id"]) + 1
    return 0


def poll_loop(token, chat_id, stop_event):
    offset = prime_offset(token)
    log("[bot] polling started")
    while not stop_event.is_set():
        response = api_call(token, "getUpdates", {
            "offset": offset,
            "timeout": POLL_TIMEOUT,
            "allowed_updates": json.dumps(["message", "callback_query"]),
        }, timeout=POLL_TIMEOUT + 10)
        if response is None:
            stop_event.wait(5)
            continue
        for update in response.get("result", []):
            offset = max(offset, int(update.get("update_id", 0)) + 1)
            try:
                handle_update(token, chat_id, update)
            except Exception as exc:  # pylint: disable=broad-exception-caught
                log(f"[bot] ошибка обработки update: {type(exc).__name__}: {exc}")
    log("[bot] polling stopped")


def watcher_loop(token, chat_id, stop_event):
    states = {}
    for batch in BATCHES:
        states[batch.key] = {
            "alive": batch_alive(batch),
            "done": batch_done(batch),
            "failed": set(manifest_failures(batch)),
            "complete": batch_done(batch) >= batch.total,
            "fail_count": len(failure_lines(batch)),
            "analyzer_fail_count": len(analyzer_failure_lines(batch)),
            "analysis_mtime": analysis_mtime(batch),
        }
    last_update = datetime.now()

    while not stop_event.is_set():
        now = datetime.now()
        changed = False

        for batch in BATCHES:
            state = states[batch.key]
            alive = batch_alive(batch)
            done = batch_done(batch)
            failed = set(manifest_failures(batch))

            if alive != state["alive"]:
                state["alive"] = alive
                changed = True
                if alive:
                    send_message(
                        token, chat_id,
                        f"▶️ {html.escape(batch.title)} запущен.\n"
                        + status_text(batch),
                        reply_markup=main_keyboard(), parse_mode="HTML")
                elif done >= batch.total:
                    send_message(
                        token, chat_id,
                        f"🏁 {html.escape(batch.title)} завершён: "
                        f"{done}/{batch.total}.\n" + status_text(batch),
                        reply_markup=main_keyboard(), parse_mode="HTML")
                else:
                    send_message(
                        token, chat_id,
                        f"⏹ {html.escape(batch.title)} остановлен.\n"
                        + status_text(batch),
                        reply_markup=main_keyboard(), parse_mode="HTML")

            if done != state["done"]:
                state["done"] = done
                changed = True
                if done >= batch.total and not state["complete"]:
                    state["complete"] = True
                    send_message(
                        token, chat_id,
                        f"🏁 {html.escape(batch.title)}: "
                        f"{done}/{batch.total} прогонов готово.\n"
                        + status_text(batch),
                        reply_markup=main_keyboard(), parse_mode="HTML")
                elif alive:
                    send_message(
                        token, chat_id, progress_snapshot(batch),
                        reply_markup=main_keyboard())

            if failed != state["failed"]:
                new_failed = failed - state["failed"]
                state["failed"] = failed
                if new_failed:
                    send_message(
                        token, chat_id,
                        f"⚠️ {html.escape(batch.title)}: упал прогон\n"
                        + "\n".join(
                            f"<code>{html.escape(item)}</code>"
                            for item in sorted(new_failed)),
                        parse_mode="HTML")

            failures = failure_lines(batch)
            if len(failures) > state["fail_count"]:
                new_failures = failures[state["fail_count"]:]
                send_message(
                    token, chat_id,
                    f"⚠️ {html.escape(batch.title)}: новые ошибки:\n"
                    + "\n".join(new_failures[-5:]))
            state["fail_count"] = len(failures)

            analyzer_failures = analyzer_failure_lines(batch)
            if len(analyzer_failures) > state["analyzer_fail_count"]:
                new_analyzer = analyzer_failures[state["analyzer_fail_count"]:]
                send_message(
                    token, chat_id,
                    f"⚠️ {html.escape(batch.title)}: новые ошибки анализатора:\n"
                    + "\n".join(new_analyzer[-5:]))
            state["analyzer_fail_count"] = len(analyzer_failures)

            mtime = analysis_mtime(batch)
            if mtime and mtime != state["analysis_mtime"]:
                state["analysis_mtime"] = mtime
                summary = analysis_status_summary(batch)
                if summary:
                    send_message(
                        token, chat_id,
                        f"🧪 {html.escape(batch.title)}\n{summary}",
                        reply_markup=main_keyboard(), parse_mode="HTML")

        if any(batch_alive(batch) for batch in BATCHES):
            if changed or now - last_update >= UPDATE_EVERY:
                send_message(
                    token, chat_id, status_text(),
                    reply_markup=main_keyboard(), parse_mode="HTML")
                last_update = now
        stop_event.wait(30)


# ---------------------------------------------------------------------------
# Точка входа
# ---------------------------------------------------------------------------

def main():
    load_env_file(os.path.join(ROOT, ".env"))
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        log(
            "TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID не заданы. "
            "Добавьте их в .env и запустите скрипт снова.")
        return 2

    stop_event = threading.Event()

    def handle_signal(signum, _frame):
        log(f"[bot] signal {signum}, stopping")
        stop_event.set()
        RUNNING.clear()

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    send_message(
        token, chat_id,
        "🤖 Бот запущен.\n" + status_text(),
        reply_markup=main_keyboard(), parse_mode="HTML")

    watcher = threading.Thread(
        target=watcher_loop, args=(token, chat_id, stop_event), daemon=True)
    watcher.start()

    poll_loop(token, chat_id, stop_event)
    watcher.join(timeout=5)
    return 0


if __name__ == "__main__":
    sys.exit(main())
