# automata v3 — социально-эмоциональные взаимодействия дискретных автоматов

**Rust-ядро · 1620 агентов · 54 сценария · 1213 дней · ClickHouse + Python-аналитика**

<p>
  <img alt="Rust" src="https://img.shields.io/badge/Rust-std--only-b7410e?logo=rust&logoColor=white">
  <img alt="Python" src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white">
  <img alt="ClickHouse" src="https://img.shields.io/badge/ClickHouse-26.x-FFCC01?logo=clickhouse&logoColor=black">
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black">
  <img alt="Validation" src="https://img.shields.io/badge/validation-26%2F26-3fb950">
  <img alt="Scenarios" src="https://img.shields.io/badge/scenarios-54%2F54-3fb950">
</p>

Программный комплекс для исследования динамики социально-психологической структуры
отношений в коллективах агентов. Проект выполнен в рамках научно-исследовательской
работы факультета прикладной математики и информатики ТФ МГУ им. М.В. Ломоносова.

Коллектив моделируется как многоагентная система дискретных автоматов: состояние
каждого агента зависит от эмоционального фона, индивидуального поведенческого
архетипа и направленных реляционных связей с другими агентами.

> **Текущая версия — v3 (Rust).** Ветка `v3-rust-core` содержит актуальную
> реализацию, а `main` синхронизирована с ней. Ветка `v2-fixed` заморожена:
> она используется только для сравнения результатов и не развивается.

---

## Витрина

| 54 сценария | 232 996 346 контактов | 26/26 проверок | 8/8 шагов аналитики |
|---:|---:|---:|---:|
| 18 серий × 3 инициализации | 1213 дней, 8 семестров | целостность и детерминизм | baseline → H1–H18 → эмоции |

Веб-витрина (`web/`, вкладка «Витрина» в `automata-web`):

![Веб-витрина automata v3](docs/assets/showcase.png)

### Что подтвердилось

| Результат | Значение |
|---|---:|
| Аттракторная сходимость финальных Trust-матриц | **r = 0,940** (min 0,745) |
| Влияние Деструктора на распад пар | **OR = 1,072** |
| Эффект первого семестра (path dependency) | **ρ = 0,899** |
| Иерархия отказов по архетипам | Nihility 75,9 % → Harmony 2,6 % |
| Отказ как самый интенсивный исход контакта | 4,91/4,93 против ~2,73–2,76 |
| Отказ разделяет участников, успех и неудача — синхронизируют | r ≈ −0,21…−0,36 против 0,38–0,64 |

### Что не подтвердилось

- **Коллапс энтропии выбора:** 0,953 → 0,959, а не 0,9 → 0,15–0,25.
- **Фазовый переход связности:** μ = 1,000 во всех семестрах.
- **Цепная реакция отказов:** r = 0,278, но внутри архетипов всего 0,018.
- **Эхо-камеры эмоций:** дисперсия ×1,04, Spearman ρ = 0,000.
- **Семестровая амнезия:** H12 не подтверждена.
- **Ловушка логарифма:** бимодальность есть у всех архетипов, не только у `log(U)`.
- **Оппортунист в спортзале:** кластеризация 0,147–0,178 у всех.
- **Тёплые острова:** крупные кластеры смешанные, а не гомогенные.
- **Влияние инициализации:** EMPTY больше не даёт +25–30 % контактов; разброс <0,4 %.
- **Джини отказов 0,189:** в v3 — 0,503, топ-10 % дают 33,7 % отказов.

Это не регрессия, а результат чистой Rust-реализации: v3 исправляет
особенности v2 (устойчивые ID, расписания после ротации, свободные места,
секции спортзала) и показывает, какие макроэффекты действительно устойчивы,
а какие были артефактами старого прогона. Подробный разбор — в
[`docs/drafts/v3-results-2026-12-01.md`](docs/drafts/v3-results-2026-12-01.md).

### Графики

![Суммарные контакты по сценариям](docs/assets/01a_total_by_scenario.png)

![Аттракторная сходимость сетей](docs/assets/07_attractor.png)

![Воскресный сброс эмоций](docs/assets/10_sunday_reset.png)

![Эмоции после контакта по исходам](docs/assets/19_contact_emotions_by_outcome.png)

### Архитектура

```mermaid
flowchart TB
    CLI[automata-cli] --> CORE[automata-core<br/>эмоции · отношения · RNG]
    CLI --> UNI[automata-university<br/>календарь · кампус · ротация]
    CLI --> IO[automata-io<br/>manifest · CSV · ClickHouse · resume]
    IO --> CH[(ClickHouse)]
    WEB[automata-web] --> RUNS[(data/v3)]
    WEB --> SPA[web/dist<br/>React + Vite]
    PY[Python-аналитика] --> CH
    BOT[Telegram-бот] --> RUNS
```

### Быстрый старт

```bash
# Rust-ядро и тесты
cd rust
cargo build --release --workspace
cargo test --workspace

# Один сценарий
cargo run --release -p automata-cli -- run \
  --run-number 55 --output-dir ../data/v3/Run55_Erudition_EMPTY \
  --days 1213 --threads 8 --checkpoint-every 30 --clickhouse

# Полный батч: 54 сценария, 5 одновременно по 2 потока
cargo run --release -p automata-cli -- batch \
  --output-dir ../data/v3 --days 1213 \
  --jobs 5 --threads 2 --checkpoint-every 30 \
  --clickhouse --no-csv

# Аналитика после батча
cd ..
./venv/bin/python scripts/run_v3_analysis.py
```

---

## Содержание

1. [Состав репозитория](#1-состав-репозитория)
2. [Модель](#2-модель)
3. [Архитектура v3](#3-архитектура-v3)
4. [Требования](#4-требования)
5. [Быстрый старт](#5-быстрый-старт)
6. [Запуск симуляции](#6-запуск-симуляции)
7. [Веб-панель](#7-веб-панель)
8. [ClickHouse](#8-clickhouse)
9. [Аналитика](#9-аналитика)
10. [Telegram-бот](#10-telegram-бот)
11. [Результаты и документация](#11-результаты-и-документация)
12. [v2 (legacy)](#12-v2-legacy)

---

## 1. Состав репозитория

| Путь | Назначение |
|---|---|
| `rust/` | Вычислительное ядро v3, университетский мир, I/O, CLI и веб-API |
| `web/` | SPA-панель на React + TypeScript + Vite |
| `scripts/` | Python-аналитика, валидаторы, когорты и Telegram-бот |
| `clickhouse/initdb/` | Схема таблиц, cohort-views и колонки эмоций после контактов |
| `docs/` | Архитектура v3, сигма-модель, диагностика и результаты |
| `core/`, `model/`, `gui/`, `main.py` | Легаси-реализация v2 (Python + C++), заморожена в `v2-fixed` |
| `scenarios_archive/` | Сценарии v2 |

## 2. Модель

- **1620 агентов** в каждом прогоне: 1500 бакалавров (60 групп) и 120
  магистрантов (6 направлений × 2 года × 10 человек).
- **7 эмоциональных осей** в диапазоне `[-30, 30]`: печаль–радость,
  страх–спокойствие, гнев–смирение, отвращение–принятие, привычка–удивление,
  стыд–уверенность, отчуждение–открытость.
- **Три реляционные функции** на шкале `[-100, 100]`: выгода `U`, симпатия `A`,
  доверие `T`; плюс чувствительность к частоте контактов.
- **Девять архетипов**: аналитик, нонконформист, медиатор, конкурент,
  оппортунист, протектор, деструктор, инноватор, рефлектор.
- **Исход контакта** `σ ∈ {-1, 0, +1}`: неудача, отказ, успех. Отказ вызывает
  резкую отрицательную реакцию, успех и неудача остаются положительными по
  `U/T/A`; эмоциональные реакции используют снимок `E(t)` до взаимодействия.
- **Университетский мир**: 1213 календарных дней, 8 семестров, июль и август
  пропускаются, 1040 учебных дней и 173 воскресенья. День состоит из девяти
  слотов: четыре пары, три перемены, спортзал и `CLEANUP`.
- **54 сценария** = 18 серий × 3 инициализации (`EMPTY`, `MIXED`, `RANDOM`).
  В ClickHouse v3 занимает номера **55–108**, v2 — номера 1–54.

Подробные правила модели и отличия от v2 описаны в
[`docs/v3-rust-migration.md`](docs/v3-rust-migration.md) и
[`docs/sigma-model.md`](docs/sigma-model.md).

## 3. Архитектура v3

Rust-бэкенд разделён на пять крейтов:

- **`automata-core`** — std-only ядро без `unsafe`: эмоции, отношения,
  архетипы, RNG SplitMix64 и детерминированный параллелизм. Внешних
  зависимостей нет, поэтому ядро собирается без доступа к crates.io.
- **`automata-university`** — календарь, популяция, кампус, расписания,
  посадка студентов, взаимодействия и ротация с сохранением отношений.
- **`automata-io`** — манифесты, потоковые CSV, HTTP-клиент ClickHouse,
  снапшоты, возобновляемый runner и параллельный batch.
- **`automata-web`** — read-only HTTP/JSON API, SSE-поток прогресса и раздача
  статической SPA.
- **`automata-cli`** — команды `core`, `university`, `run` и `batch`.

Python остаётся для аналитики, графиков и Telegram-бота. Детерминизм
обеспечивается явными потоками RNG, сортированными контейнерами и отсутствием
межпоточных `f32`-редукций: число потоков влияет на скорость, но не на
результат.

## 4. Требования

- **Rust** stable (проект проверен на 1.99/1.100);
- **Python** 3.10+ для аналитики и бота;
- **Node.js** 20+ и npm — только для сборки веб-панели;
- **ClickHouse** 26.x — для полного батча и аналитики (локально удобно через
  Docker Compose);
- 8 ГБ RAM и несколько свободных гигабайт на диске для одного прогона;
  полный батч и ClickHouse требуют заметно больше места.

## 5. Быстрый старт

### Python-окружение

```bash
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
```

### Сборка Rust

```bash
cd rust
cargo build --release --workspace
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
```

Детерминизм на разных числах потоков проверяется отдельно:

```bash
cargo test --release -p automata-core --test determinism -- --ignored
cargo test --release -p automata-university full_horizon_matches -- --ignored
```

### Сборка веб-панели

```bash
cd web
npm ci
npm run build      # результат в web/dist
```

`web/dist` не хранится в git — его нужно собрать перед запуском
`automata-web`, иначе сервер отдаст встроенную упрощённую панель.

### Проверка без ClickHouse

Короткий прогон университетского мира в памяти:

```bash
cd rust
cargo run --release -p automata-cli -- university \
  --days 30 --seed 42 --threads 4
```

## 6. Запуск симуляции

### Один сценарий

```bash
cd rust
cargo run --release -p automata-cli -- run \
  --run-number 55 \
  --output-dir ../data/v3/Run55_Erudition_EMPTY \
  --days 1213 --threads 8 --checkpoint-every 30 --clickhouse
```

Runner создаёт `manifest.txt`, `snapshot.bin` и CSV-логи. Повторный запуск с
теми же аргументами продолжает прогон с последнего чекпоинта; завершённый
сценарий пропускается. `--clickhouse` дополнительно пишет строки в физические
таблицы ClickHouse, `--no-csv` отключает CSV-зеркало (режим для больших
батчей).

### Полный батч из 54 сценариев

```bash
cd rust
cargo run --release -p automata-cli -- batch \
  --output-dir ../data/v3 --days 1213 \
  --jobs 5 --threads 2 --checkpoint-every 30 \
  --clickhouse --no-csv
```

- `--jobs N` — сколько сценариев считается одновременно;
- `--threads N` — число потоков внутри одного сценария;
- завершённые сценарии пропускаются, прерванные возобновляются;
- `--run-numbers 55,56,58` запускает подмножество;
- `--fail-fast` останавливает батч на первой ошибке.

Production-конфигурация — `--jobs 5 --threads 2`: она оставляет запас по CPU,
температуре и питанию на 6-ядерном/12-поточном сервере.

## 7. Веб-панель

```bash
cd rust
cargo run --release -p automata-web -- \
  --bind 127.0.0.1:8080 \
  --data-dir ../data/v3 \
  --plots-dir ../data/v3/plots \
  --web-dir ../web/dist
```

Панель показывает манифесты прогонов, прогресс, отчёты и графики. API
read-only: сервер не запускает симуляции и не изменяет данные.

Вкладка **«Университет»** воспроизводит структуру исходного Tkinter-окна:
аутентичную геометрию кампуса (25 лекционных аудиторий, 75 семинарских,
коридор и три секции спортзала), посадку агентов на места, переключение
дней и тактов дня, карточку агента с эмоциями и реляционными функциями.
Связи на карте строятся по рассадке текущего такта: сначала выбираются
соседние места и группа контакта, затем рисуются только рёбра участников
этой группы. Цвет ребра показывает результат контакта — успех, отказ или
неудачу.

![Карта кампуса в веб-панели](docs/assets/university.png)

Кнопка **«Собрать команду»** открывает конструктор запуска: сценарий,
год, seed, шанс магистратуры, дни, потоки и чекпоинты. Состав архетипов и
лимиты 1500/120 в v3 фиксированы сценарием, поэтому показываются только для
просмотра. Конструктор не запускает процессы, а формирует готовую команду
`automata-cli` с production-параметрами `--jobs 5 --threads 2`.

Основные эндпоинты:

- `GET /api/health`
- `GET /api/runs`
- `GET /api/runs/<number|run_id|directory>`
- `GET /api/runs/<key>/reports`
- `GET /api/runs/<key>/viewer` — снимок, расписания, комнаты и агенты
- `GET /api/runs/<key>/graph` — дедуплицированный граф отношений для карты
- `GET /api/runs/<key>/relations/<stable_id>` — исходящие связи агента
- `GET /api/scenarios` — фиксированная матрица v3 и веса архетипов
- `GET /api/events` — SSE-поток прогресса
- `GET /files/runs/<key>/<file>`
- `GET /plots/<file>`

Если задан `AUTOMATA_WEB_TOKEN`, эндпоинты `/api`, `/files` и `/plots`
требуют bearer-токен; сама панель остаётся публичной, чтобы запросить токен у
пользователя.

Для постоянной работы панель запускается user-сервисом
`automata-web.service` на сервере (`127.0.0.1:8099`). Доступ с ноутбука —
через SSH-туннель:

```bash
ssh -N -C -L 8099:127.0.0.1:8099 georgiy@100.87.137.39
```

После этого панель открывается на `http://127.0.0.1:8099`.

Для разработки:

```bash
cd web
npm run dev        # проксирует /api, /files и /plots на 127.0.0.1:8080
```

## 8. ClickHouse

Локальный сервер:

```bash
cp .env.example .env    # заполнить CLICKHOUSE_PASSWORD
docker compose up -d
```

При первом старте ClickHouse автоматически применяет скрипты из
`clickhouse/initdb/`:

1. `01_init_tables.sql` — физические таблицы;
2. `02_cohort_views.sql` — read-only views `automata_v2` и `automata_v3`;
3. `03_interaction_emotions.sql` — 14 `Int8`-колонок эмоций участников после
   контакта.

Если база уже существует, скрипты можно применить вручную:

```bash
for f in clickhouse/initdb/*.sql; do
  docker exec -i clickhouse-server clickhouse-client --multiquery < "$f"
done
```

Физические таблицы живут в базе `default`; аналитика подключается к
`automata_v2` или `automata_v3`, поэтому когорты не смешиваются. v2 занимает
сценарии 1–54, v3 — 55–108. `run_id` v3 — UUIDv5 от имени сценария и seed,
поэтому повторный прогон идемпотентен.

Параметры подключения читаются из окружения:

```env
CLICKHOUSE_HOST=127.0.0.1
CLICKHOUSE_PORT=8123
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=...
CLICKHOUSE_SECURE=False
```

Пароль никогда не печатается в логах. Таймауты `CLICKHOUSE_TIMEOUT_MS` и
`CLICKHOUSE_MUTATION_TIMEOUT_MS` можно переопределить для медленных дисков.

## 9. Аналитика

После завершения батча:

```bash
./venv/bin/python scripts/run_v3_analysis.py
```

Скрипт ждёт 54 завершённых манифеста и последовательно запускает восемь шагов:

1. `validate_v3_batch.py --full` — 26 проверок целостности;
2. `baseline_9.py` — базовые распределения и блоки 01–09;
3. `hypotheses_9.py` — гипотезы H10–H18;
4. `mega_research.py` — 18 исследовательских блоков;
5. `sunday_reset_analysis.py` — эффект воскресного сброса;
6. `research_analyzer.py` — дополнительный срез;
7. `advanced_research.py` — макрогипотезы H1–H6;
8. `contact_emotions_analysis.py` — эмоции после каждого контакта.

Результаты пишутся в `data/v3/analysis/` (Markdown-отчёты и
`analysis_status.json`) и `data/v3/plots/` (PNG/PDF). Существующие отчёты v2 не
перезаписываются.

Отдельные анализаторы используют общий модуль `scripts/cohort.py`. При ручном
запуске нужно явно выбрать когорту, иначе по умолчанию будет v2:

```bash
export AUTOMATA_COHORT=v3
export AUTOMATA_RUN_MIN=55
export AUTOMATA_RUN_MAX=108
export CLICKHOUSE_DATABASE=automata_v3
export AUTOMATA_OUTPUT_DIR="$PWD/data/v3/analysis"
export AUTOMATA_PLOTS_DIR="$PWD/data/v3/plots"
./venv/bin/python scripts/baseline_9.py
```

Валидация батча:

```bash
./venv/bin/python scripts/validate_v3_batch.py --full
```

## 10. Telegram-бот

Бот `scripts/tg_batch_watcher.py` следит одновременно за v2 и v3, читает
манифесты Rust-раннера и автоматически определяет активную когорту.

```bash
nohup ./venv/bin/python scripts/tg_batch_watcher.py \
  > data/tg_bot.log 2>&1 &
```

Токен и chat_id берутся из `.env`:

```env
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
```

Команды: `/status`, `/progress`, `/resources`, `/logs`, `/analysis_logs`,
`/restart`, `/stop`. Когорту можно указать явно: `/status v3`, `/logs v2`.
Разрушительные действия для замороженной v2 запрещены. Секреты ClickHouse
остаются в серверном `.env` и не выводятся в чат.

## 11. Результаты и документация

Полный прогон v3: **54/54 сценария**, **232 996 346 контактов**,
**26/26 проверок валидации**, **8/8 шагов аналитики**. Сводка результатов,
сравнение с v2 и вердикты H1–H18:

- [`docs/drafts/v3-results-2026-12-01.md`](docs/drafts/v3-results-2026-12-01.md)

Документация:

- [`docs/v3-rust-migration.md`](docs/v3-rust-migration.md) — архитектура,
  семантика, детерминизм и отличия от v2;
- [`docs/sigma-model.md`](docs/sigma-model.md) — модель отказа и реакции;
- [`docs/bug-pipeline.md`](docs/bug-pipeline.md) — разбор ошибок пайплайна;
- [`docs/drafts/v3-crash-2026-11-29.md`](docs/drafts/v3-crash-2026-11-29.md) —
  диагностика сбоя сервера и восстановление после переиспользования ID;
- [`rust/README.md`](rust/README.md) — подробности по Rust-бэкенду и командам.

## 12. v2 (legacy)

Ветка `v2-fixed` содержит прежнюю реализацию: Python-оболочку, C++-ядро с
OpenMP, GUI и сценарии 1–54. Она заморожена и нужна для сравнения с v3.
Быстрый запуск v2:

```bash
./install.sh
./build.sh
./run.sh
```

Headless-режим:

```bash
./venv/bin/python main.py \
  --scenario scenarios_archive/SCENARIO_NAME.json \
  --silent --steps 100
```

v2 и v3 используют одни и те же физические таблицы ClickHouse, но разные
диапазоны `scenario_name` и разные cohort-views, поэтому их результаты не
смешиваются.
