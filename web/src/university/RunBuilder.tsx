import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import type { ScenarioEntry, ScenarioMatrix } from './types'

interface RunBuilderProps {
  open: boolean
  initialRunNumber: number | null
  onClose: () => void
}

type Mode = 'run' | 'batch'

interface FormState {
  mode: Mode
  runNumber: number
  seed: string
  year: string
  masterChance: number
  days: string
  threads: string
  jobs: string
  checkpointEvery: string
  outputDir: string
  logInteractions: boolean
  logStates: boolean
  logRelations: boolean
  logCsv: boolean
  clickhouse: boolean
  failFast: boolean
  batchAll: boolean
}

const DEFAULT_FORM: FormState = {
  mode: 'run',
  runNumber: 55,
  seed: '42',
  year: '2024',
  masterChance: 0.3,
  days: '1213',
  threads: '2',
  jobs: '5',
  checkpointEvery: '30',
  outputDir: '../data/v3',
  logInteractions: true,
  logStates: true,
  logRelations: true,
  logCsv: true,
  clickhouse: false,
  failFast: false,
  batchAll: true,
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:=@%+-]+$/.test(value)) return value
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function nonNegativeInteger(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null
  return Number(value)
}

function positiveInteger(value: string): number | null {
  const parsed = nonNegativeInteger(value)
  return parsed !== null && parsed > 0 ? parsed : null
}

function expectedCounts(weights: number[], total: number): number[] {
  const sum = weights.reduce((acc, value) => acc + value, 0)
  if (sum === 0) return weights.map(() => 0)
  if (sum === total) return weights
  return weights.map((value) => Math.round((value / sum) * total))
}

function compositionNote(weights: number[], total: number): string | null {
  const sum = weights.reduce((acc, value) => acc + value, 0)
  return sum === total ? null : 'равномерное распределение, показаны ожидаемые числа'
}

function Composition({
  title,
  total,
  archetypes,
  weights,
  accent,
}: {
  title: string
  total: number
  archetypes: ScenarioMatrix['archetypes']
  weights: number[]
  accent: string
}) {
  const counts = expectedCounts(weights, total)
  const max = Math.max(1, ...counts)
  const note = compositionNote(weights, total)
  return (
    <section className="run-composition">
      <header>
        <span>{title}</span>
        <strong>{total}</strong>
      </header>
      <div className="run-composition-rows">
        {archetypes.map((archetype, index) => (
          <div className="run-composition-row" key={archetype.name}>
            <span>{archetype.localized}</span>
            <span className="run-composition-bar">
              <i
                style={{
                  width: `${(counts[index] / max) * 100}%`,
                  background: accent,
                }}
              />
            </span>
            <b>{counts[index]}</b>
          </div>
        ))}
      </div>
      {note && <p className="run-composition-note">{note}</p>}
    </section>
  )
}

export default function RunBuilder({
  open,
  initialRunNumber,
  onClose,
}: RunBuilderProps) {
  const [matrix, setMatrix] = useState<ScenarioMatrix | null>(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [formError, setFormError] = useState('')
  const [importNote, setImportNote] = useState('')
  const [copied, setCopied] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const initialRunRef = useRef<number | null>(initialRunNumber)
  initialRunRef.current = initialRunNumber

  // Prefetch the fixed matrix so opening the dialog is instant even when the
  // browser is slow to reuse a preconnected socket.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const data = await api<ScenarioMatrix>('/api/scenarios')
        if (cancelled) return
        setMatrix(data)
        setForm((current) => {
          const wanted = initialRunRef.current ?? current.runNumber
          const exists = data.scenarios.some((item) => item.number === wanted)
          return {
            ...current,
            runNumber: exists ? wanted : data.scenarios[0]?.number ?? 55,
            year: String(data.default_start_year),
            masterChance: data.default_master_chance,
            days: String(data.default_days),
            checkpointEvery: String(data.default_checkpoint_every),
          }
        })
      } catch (caught) {
        if (!cancelled) {
          setLoadError(caught instanceof Error ? caught.message : String(caught))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setCopied(false)
    setImportNote('')
    setFormError('')
    if (!matrix || initialRunNumber === null) return
    if (!matrix.scenarios.some((item) => item.number === initialRunNumber)) return
    setForm((current) =>
      current.runNumber === initialRunNumber
        ? current
        : { ...current, runNumber: initialRunNumber },
    )
  }, [open, initialRunNumber, matrix])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const scenario: ScenarioEntry | null =
    matrix?.scenarios.find((item) => item.number === form.runNumber) ?? null

  const validation = useMemo(() => {
    const seed = nonNegativeInteger(form.seed)
    const year = Number(form.year)
    const days = positiveInteger(form.days)
    const threads = positiveInteger(form.threads)
    const jobs = positiveInteger(form.jobs)
    const checkpoint = positiveInteger(form.checkpointEvery)
    if (seed === null) return 'Seed должен быть целым неотрицательным числом'
    if (!Number.isInteger(year) || year < 1900 || year > 2200)
      return 'Начальный год должен быть в диапазоне 1900…2200'
    if (days === null) return 'Число дней должно быть положительным'
    if (threads === null) return 'Число потоков должно быть положительным'
    if (form.mode === 'batch' && jobs === null)
      return 'Число параллельных сценариев должно быть положительным'
    if (checkpoint === null) return 'Интервал чекпоинтов должен быть положительным'
    if (!form.outputDir.trim()) return 'Укажите каталог данных'
    return ''
  }, [form])

  const command = useMemo(() => {
    if (!matrix || !scenario || validation) return ''
    const parts = [
      'cargo',
      'run',
      '--release',
      '-p',
      'automata-cli',
      '--',
      form.mode === 'batch' ? 'batch' : 'run',
    ]
    if (form.mode === 'batch') {
      parts.push('--output-dir', shellQuote(form.outputDir.trim()))
      if (!form.batchAll) {
        parts.push('--run-numbers', String(form.runNumber))
      }
      parts.push('--jobs', form.jobs)
    } else {
      const directory = `${form.outputDir.trim().replace(/\/+$/, '')}/${scenario.scenario_name}`
      parts.push('--run-number', String(form.runNumber))
      parts.push('--output-dir', shellQuote(directory))
    }
    parts.push(
      '--seed',
      form.seed,
      '--days',
      form.days,
      '--year',
      form.year,
      '--master-chance',
      form.masterChance.toFixed(2),
      '--threads',
      form.threads,
      '--checkpoint-every',
      form.checkpointEvery,
    )
    if (!form.logInteractions) parts.push('--no-interactions')
    if (!form.logStates) parts.push('--no-states')
    if (!form.logRelations) parts.push('--no-relations')
    if (!form.logCsv) parts.push('--no-csv')
    if (form.clickhouse) parts.push('--clickhouse')
    if (form.mode === 'batch' && form.failFast) parts.push('--fail-fast')
    return parts.join(' ')
  }, [form, matrix, scenario, validation])

  function patch(values: Partial<FormState>) {
    setForm((current) => ({ ...current, ...values }))
    setCopied(false)
  }

  async function copyCommand() {
    if (!command) return
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setFormError('Не удалось скопировать — выделите команду вручную')
    }
  }

  async function importJson(file: File) {
    setImportNote('')
    setFormError('')
    try {
      const data = JSON.parse(await file.text()) as Record<string, unknown>
      const values: Partial<FormState> = {}
      if (typeof data.seed === 'number' || typeof data.seed === 'string') {
        values.seed = String(data.seed)
      }
      if (typeof data.start_year === 'number') values.year = String(data.start_year)
      else if (typeof data.year === 'number') values.year = String(data.year)
      if (typeof data.master_chance === 'number') {
        values.masterChance = Math.min(1, Math.max(0, data.master_chance))
      }
      if (typeof data.days === 'number') values.days = String(data.days)
      if (typeof data.threads === 'number') values.threads = String(data.threads)
      if (typeof data.jobs === 'number') values.jobs = String(data.jobs)
      if (typeof data.checkpoint_every === 'number') {
        values.checkpointEvery = String(data.checkpoint_every)
      }
      if (typeof data.output_dir === 'string') values.outputDir = data.output_dir
      if (typeof data.run_number === 'number' && matrix) {
        if (matrix.scenarios.some((item) => item.number === data.run_number)) {
          values.runNumber = data.run_number
        }
      }
      if (typeof data.scenario_name === 'string' && matrix) {
        const match = matrix.scenarios.find(
          (item) => item.scenario_name === data.scenario_name,
        )
        if (match) values.runNumber = match.number
      }
      patch(values)
      const legacy =
        data.bachelor_counts || data.master_counts || data.total_bac || data.total_mag
      setImportNote(
        legacy
          ? 'Параметры загружены. Лимиты и состав архетипов в v3 фиксированы сценарием и не импортируются.'
          : 'Параметры загружены из JSON.',
      )
    } catch (caught) {
      setFormError(
        caught instanceof Error
          ? `Не удалось прочитать JSON: ${caught.message}`
          : 'Не удалось прочитать JSON',
      )
    }
  }

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="agent-modal run-builder" role="dialog" aria-modal="true">
        <div className="agent-modal-head">
          <div>
            <div className="agent-eyebrow">МГУ им. М.В. Ломоносова</div>
            <h2>Конструктор запуска v3</h2>
            <div className="agent-sub">
              Параметры учебного года и готовая команда для automata-cli.
              Интерфейс только собирает команду и не запускает процессы.
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>

        <div className="agent-body run-builder-body">
          <div className="run-builder-top">
            <button
              className="run-builder-load"
              onClick={() => fileRef.current?.click()}
            >
              📁 Загрузить готовый сценарий (JSON)
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void importJson(file)
                event.target.value = ''
              }}
            />
            <span className="run-builder-note">
              v3: лимиты 1500/120 и состав архетипов заданы сценарием
            </span>
          </div>

          {loadError && <div className="wizard-error">{loadError}</div>}
          {!matrix && !loadError && (
            <div className="uni-loading">Загрузка матрицы сценариев…</div>
          )}

          {matrix && (
            <>
              <section className="run-builder-group">
                <h3>Глобальные параметры</h3>
                <div className="run-builder-grid">
                  <label>
                    Сценарий
                    <select
                      value={form.runNumber}
                      onChange={(event) =>
                        patch({ runNumber: Number(event.target.value) })
                      }
                    >
                      {matrix.scenarios.map((item) => (
                        <option key={item.number} value={item.number}>
                          {item.number} · {item.scenario_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Режим
                    <select
                      value={form.mode}
                      onChange={(event) =>
                        patch({ mode: event.target.value as Mode })
                      }
                    >
                      <option value="run">Один прогон</option>
                      <option value="batch">Пакетный запуск</option>
                    </select>
                  </label>
                  <label>
                    Начальный год
                    <input
                      value={form.year}
                      inputMode="numeric"
                      onChange={(event) => patch({ year: event.target.value })}
                    />
                  </label>
                  <label>
                    Seed
                    <input
                      value={form.seed}
                      inputMode="numeric"
                      onChange={(event) => patch({ seed: event.target.value })}
                    />
                  </label>
                  <label className="run-builder-wide">
                    Шанс магистратуры
                    <span className="run-builder-slider">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={form.masterChance}
                        onChange={(event) =>
                          patch({ masterChance: Number(event.target.value) })
                        }
                      />
                      <b>{Math.round(form.masterChance * 100)}%</b>
                    </span>
                  </label>
                </div>
              </section>

              <section className="run-builder-group">
                <h3>Лимиты мест (фиксированы)</h3>
                <div className="run-builder-caps">
                  <div>
                    <span>Бакалавриат</span>
                    <strong>{matrix.bachelor_total}</strong>
                  </div>
                  <div>
                    <span>Магистратура</span>
                    <strong>{matrix.master_total}</strong>
                  </div>
                  <p>
                    В отличие от Tkinter-визарда, v3 не принимает произвольные
                    лимиты: они входят в определение сценария.
                  </p>
                </div>
              </section>

              {scenario && (
                <section className="run-builder-group">
                  <h3>
                    Состав агентов · {scenario.scenario_name}
                  </h3>
                  <div className="run-builder-compositions">
                    <Composition
                      title="БАКАЛАВРИАТ"
                      total={matrix.bachelor_total}
                      archetypes={matrix.archetypes}
                      weights={scenario.bachelor_weights}
                      accent="var(--accent)"
                    />
                    <Composition
                      title="МАГИСТРАТУРА"
                      total={matrix.master_total}
                      archetypes={matrix.archetypes}
                      weights={scenario.master_weights}
                      accent="#8b5cf6"
                    />
                  </div>
                  <p className="run-builder-note">
                    Веса взяты из матрицы v3; для сценариев с равномерным
                    распределением показаны ожидаемые числа.
                  </p>
                </section>
              )}

              <section className="run-builder-group">
                <h3>Исполнение</h3>
                <div className="run-builder-grid">
                  <label>
                    Дней симуляции
                    <input
                      value={form.days}
                      inputMode="numeric"
                      onChange={(event) => patch({ days: event.target.value })}
                    />
                  </label>
                  <label>
                    Потоков на сценарий
                    <input
                      value={form.threads}
                      inputMode="numeric"
                      onChange={(event) => patch({ threads: event.target.value })}
                    />
                  </label>
                  {form.mode === 'batch' && (
                    <label>
                      Сценариев параллельно
                      <input
                        value={form.jobs}
                        inputMode="numeric"
                        onChange={(event) => patch({ jobs: event.target.value })}
                      />
                    </label>
                  )}
                  {form.mode === 'batch' && (
                    <label className="run-builder-wide run-builder-checkline">
                      <input
                        type="checkbox"
                        checked={form.batchAll}
                        onChange={(event) =>
                          patch({ batchAll: event.target.checked })
                        }
                      />
                      Все 54 сценария матрицы (снять — только выбранный)
                    </label>
                  )}
                  <label>
                    Чекпоинт, дней
                    <input
                      value={form.checkpointEvery}
                      inputMode="numeric"
                      onChange={(event) =>
                        patch({ checkpointEvery: event.target.value })
                      }
                    />
                  </label>
                  <label className="run-builder-wide">
                    Каталог данных
                    <input
                      value={form.outputDir}
                      onChange={(event) =>
                        patch({ outputDir: event.target.value })
                      }
                    />
                  </label>
                </div>

                <div className="run-builder-checks">
                  <label>
                    <input
                      type="checkbox"
                      checked={form.logInteractions}
                      onChange={(event) =>
                        patch({ logInteractions: event.target.checked })
                      }
                    />
                    interactions
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={form.logStates}
                      onChange={(event) =>
                        patch({ logStates: event.target.checked })
                      }
                    />
                    states
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={form.logRelations}
                      onChange={(event) =>
                        patch({ logRelations: event.target.checked })
                      }
                    />
                    relations
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={form.logCsv}
                      onChange={(event) =>
                        patch({ logCsv: event.target.checked })
                      }
                    />
                    CSV-зеркало
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={form.clickhouse}
                      onChange={(event) =>
                        patch({ clickhouse: event.target.checked })
                      }
                    />
                    ClickHouse (CLICKHOUSE_* из окружения)
                  </label>
                  {form.mode === 'batch' && (
                    <label>
                      <input
                        type="checkbox"
                        checked={form.failFast}
                        onChange={(event) =>
                          patch({ failFast: event.target.checked })
                        }
                      />
                      остановиться на первой ошибке
                    </label>
                  )}
                </div>
              </section>

              {(formError || validation) && (
                <div className="wizard-error">{formError || validation}</div>
              )}
              {importNote && <div className="run-builder-import">{importNote}</div>}

              <section className="run-builder-group">
                <h3>Команда запуска</h3>
                <pre className="run-builder-command">{command || '—'}</pre>
                <div className="run-builder-actions">
                  <button onClick={() => void copyCommand()} disabled={!command}>
                    {copied ? 'Скопировано ✓' : 'Скопировать команду'}
                  </button>
                  <span>
                    Выполните команду из каталога <code>rust/</code>.
                    Production-пакет: <code>--jobs 5 --threads 2</code>.
                  </span>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
