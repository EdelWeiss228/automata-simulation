import { useEffect, useMemo, useState } from 'react'
import { api, post } from '../api'
import type {
  DemoSummary,
  ScenarioMatrix,
  SessionResponse,
} from './types'

interface DemoModalProps {
  open: boolean
  onClose: () => void
  onStarted: (response: SessionResponse) => void
}

const FALLBACK_ARCHETYPES = [
  { name: 'Erudition', localized: 'Аналитик' },
  { name: 'Enigmata', localized: 'Нонконформист' },
  { name: 'Harmony', localized: 'Медиатор' },
  { name: 'Hunt', localized: 'Конкурент' },
  { name: 'Elation', localized: 'Оппортунист' },
  { name: 'Preservation', localized: 'Протектор' },
  { name: 'Nihility', localized: 'Деструктор' },
  { name: 'Trailblaze', localized: 'Инноватор' },
  { name: 'Remembrance', localized: 'Рефлектор' },
]

type Tab = 'manual' | 'json'
type EmotionDist = 'Legacy' | 'Uniform' | 'Normal'

interface ManualForm {
  seed: string
  year: string
  days: string
  masterChance: string
  bachelors: string
  masters: string
  label: string
  relationMode: 'EMPTY' | 'MIXED' | 'RANDOM'
  emotionDist: EmotionDist
  emotionMin: string
  emotionMax: string
  emotionMean: string
  emotionStd: string
  emotionMultiplier: string
  customCounts: boolean
}

const DEFAULT_FORM: ManualForm = {
  seed: '42',
  year: '2024',
  days: '1213',
  masterChance: '0.3',
  bachelors: '1500',
  masters: '120',
  label: '',
  relationMode: 'MIXED',
  emotionDist: 'Legacy',
  emotionMin: '-15',
  emotionMax: '15',
  emotionMean: '0',
  emotionStd: '5',
  emotionMultiplier: '1',
  customCounts: false,
}

const JSON_EXAMPLE = `{
  "seed": 42,
  "start_year": 2024,
  "days": 1213,
  "master_chance": 0.3,
  "total_bac": 1500,
  "total_mag": 120,
  "bachelor_counts": {
    "Erudition": 250,
    "Enigmata": 150,
    "Harmony": 250,
    "Hunt": 150,
    "Elation": 150,
    "Preservation": 150,
    "Nihility": 100,
    "Trailblaze": 100,
    "Remembrance": 100
  },
  "master_counts": {
    "Erudition": 20,
    "Harmony": 20,
    "Hunt": 15,
    "Elation": 15,
    "Preservation": 15,
    "Nihility": 10,
    "Trailblaze": 10,
    "Remembrance": 10,
    "Enigmata": 5
  },
  "emotion_dist": "Uniform",
  "emotion_params": { "min": -15, "max": 15 },
  "initial_relations_mode": "MIXED",
  "label": "Демо 1500 + 120"
}`

function evenCounts(total: number, count: number): number[] {
  if (!Number.isFinite(total) || total <= 0) return Array(count).fill(0)
  const base = Math.floor(total / count)
  const rest = total - base * count
  return Array.from({ length: count }, (_, index) => base + (index < rest ? 1 : 0))
}

function toCountsMap(
  archetypes: { name: string }[],
  values: string[],
): Record<string, number> {
  const result: Record<string, number> = {}
  archetypes.forEach((archetype, index) => {
    result[archetype.name] = Math.max(0, Math.floor(Number(values[index]) || 0))
  })
  return result
}

function sum(values: string[]): number {
  return values.reduce((acc, value) => acc + Math.max(0, Math.floor(Number(value) || 0)), 0)
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
}

export default function DemoModal({ open, onClose, onStarted }: DemoModalProps) {
  const [tab, setTab] = useState<Tab>('manual')
  const [form, setForm] = useState<ManualForm>(DEFAULT_FORM)
  const [bachelorValues, setBachelorValues] = useState<string[]>(() =>
    evenCounts(1500, 9).map(String),
  )
  const [masterValues, setMasterValues] = useState<string[]>(() =>
    evenCounts(120, 9).map(String),
  )
  const [jsonText, setJsonText] = useState(JSON_EXAMPLE)
  const [archetypes, setArchetypes] = useState(FALLBACK_ARCHETYPES)
  const [preview, setPreview] = useState<DemoSummary | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [startError, setStartError] = useState('')
  const [busy, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)

  useEffect(() => {
    if (!open) return
    setStartError('')
    let cancelled = false
    void (async () => {
      try {
        const matrix = await api<ScenarioMatrix>('/api/scenarios')
        if (!cancelled && matrix.archetypes?.length) {
          setArchetypes(matrix.archetypes)
        }
      } catch {
        // The fallback list is enough to run the demo.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  const manualPayload = useMemo(() => {
    const payload: Record<string, unknown> = {
      seed: Number(form.seed),
      start_year: Number(form.year),
      days: Number(form.days),
      master_chance: Number(form.masterChance),
      total_bac: Number(form.bachelors),
      total_mag: Number(form.masters),
      initial_relations_mode: form.relationMode,
      emotion_dist: form.emotionDist,
      emotion_multiplier: Number(form.emotionMultiplier) || 1,
    }
    if (form.label.trim()) payload.label = form.label.trim()
    if (form.emotionDist === 'Uniform') {
      payload.emotion_params = {
        min: Number(form.emotionMin),
        max: Number(form.emotionMax),
      }
    } else if (form.emotionDist === 'Normal') {
      payload.emotion_params = {
        mean: Number(form.emotionMean),
        std: Number(form.emotionStd),
        min: Number(form.emotionMin),
        max: Number(form.emotionMax),
      }
    }
    if (form.customCounts) {
      payload.bachelor_counts = toCountsMap(archetypes, bachelorValues)
      payload.master_counts = toCountsMap(archetypes, masterValues)
    }
    return payload
  }, [archetypes, bachelorValues, form, masterValues])

  const payload = useMemo(() => {
    if (tab === 'manual') return manualPayload
    try {
      const parsed = JSON.parse(jsonText) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { error: 'JSON должен быть объектом' }
      }
      return parsed as Record<string, unknown>
    } catch (caught) {
      return {
        error: caught instanceof Error ? caught.message : 'Некорректный JSON',
      }
    }
  }, [jsonText, manualPayload, tab])

  const payloadError =
    'error' in payload && typeof payload.error === 'string' ? payload.error : ''

  const customMismatch = useMemo(() => {
    if (!form.customCounts || tab !== 'manual') return ''
    const bachelorTotal = Number(form.bachelors) || 0
    const masterTotal = Number(form.masters) || 0
    const bachelorSum = sum(bachelorValues)
    const masterSum = sum(masterValues)
    if (bachelorSum !== bachelorTotal) {
      return `Сумма бакалавров ${bachelorSum} не совпадает с итогом ${bachelorTotal}`
    }
    if (masterSum !== masterTotal) {
      return `Сумма магистров ${masterSum} не совпадает с итогом ${masterTotal}`
    }
    return ''
  }, [bachelorValues, form.bachelors, form.customCounts, form.masters, masterValues, tab])

  async function runPreview() {
    if (payloadError || customMismatch) {
      setPreviewError(payloadError || customMismatch)
      setPreview(null)
      return
    }
    setPreviewing(true)
    setPreviewError('')
    try {
      const summary = await post<DemoSummary>('/api/demo/preview', payload)
      setPreview(summary)
    } catch (caught) {
      setPreview(null)
      setPreviewError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setPreviewing(false)
    }
  }

  async function startDemo() {
    if (payloadError || customMismatch) {
      setStartError(payloadError || customMismatch)
      return
    }
    setBusy(true)
    setStartError('')
    try {
      const response = await post<SessionResponse>('/api/demo', payload)
      onStarted(response)
      onClose()
    } catch (caught) {
      setStartError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  function update<K extends keyof ManualForm>(key: K, value: ManualForm[K]) {
    setForm((current) => ({ ...current, [key]: value }))
    setPreview(null)
  }

  return (
    <div className="modal-backdrop" onMouseDown={() => !busy && onClose()}>
      <div
        className="agent-modal demo-modal"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="agent-modal-head">
          <div>
            <div className="agent-eyebrow">демо · в памяти · без записи</div>
            <h2>Свой прогон</h2>
            <div className="agent-sub">
              Настройте население и календарь. Ничего не попадёт в ClickHouse,
              CSV, манифесты или <code>data/v3</code>.
            </div>
          </div>
          <button className="modal-close" onClick={onClose} disabled={busy}>
            ×
          </button>
        </div>

        <div className="agent-tabs demo-tabs">
          <button
            className={tab === 'manual' ? 'active' : ''}
            onClick={() => setTab('manual')}
          >
            Вручную
          </button>
          <button
            className={tab === 'json' ? 'active' : ''}
            onClick={() => setTab('json')}
          >
            JSON
          </button>
        </div>

        <div className="demo-body">
          {tab === 'manual' ? (
            <>
              <section className="demo-section">
                <h3>Прогон</h3>
                <div className="demo-grid">
                  <label>
                    Seed
                    <input
                      value={form.seed}
                      onChange={(event) => update('seed', event.target.value)}
                    />
                  </label>
                  <label>
                    Начальный год
                    <input
                      value={form.year}
                      onChange={(event) => update('year', event.target.value)}
                    />
                  </label>
                  <label>
                    Дней
                    <input
                      value={form.days}
                      onChange={(event) => update('days', event.target.value)}
                    />
                  </label>
                  <label>
                    Шанс магистратуры
                    <input
                      value={form.masterChance}
                      onChange={(event) =>
                        update('masterChance', event.target.value)
                      }
                    />
                  </label>
                  <label>
                    Связи
                    <select
                      value={form.relationMode}
                      onChange={(event) =>
                        update(
                          'relationMode',
                          event.target.value as ManualForm['relationMode'],
                        )
                      }
                    >
                      <option value="EMPTY">EMPTY · пустые</option>
                      <option value="MIXED">MIXED · смешанные</option>
                      <option value="RANDOM">RANDOM · случайные</option>
                    </select>
                  </label>
                  <label>
                    Название
                    <input
                      value={form.label}
                      placeholder="необязательно"
                      onChange={(event) => update('label', event.target.value)}
                    />
                  </label>
                </div>
              </section>

              <section className="demo-section">
                <h3>Население</h3>
                <div className="demo-grid">
                  <label>
                    Бакалавры
                    <input
                      value={form.bachelors}
                      onChange={(event) => update('bachelors', event.target.value)}
                    />
                  </label>
                  <label>
                    Магистры
                    <input
                      value={form.masters}
                      onChange={(event) => update('masters', event.target.value)}
                    />
                  </label>
                </div>
                <label className="demo-check">
                  <input
                    type="checkbox"
                    checked={form.customCounts}
                    onChange={(event) =>
                      update('customCounts', event.target.checked)
                    }
                  />
                  Задать распределение по архетипам вручную
                </label>
                {form.customCounts && (
                  <div className="demo-counts">
                    <div className="demo-counts-head">
                      <span>Бакалавры: {sum(bachelorValues)}</span>
                      <button
                        onClick={() =>
                          setBachelorValues(
                            evenCounts(Number(form.bachelors) || 0, 9).map(String),
                          )
                        }
                      >
                        Поровну
                      </button>
                    </div>
                    {archetypes.map((archetype, index) => (
                      <label key={`b-${archetype.name}`}>
                        <span>{archetype.localized}</span>
                        <input
                          value={bachelorValues[index] ?? '0'}
                          onChange={(event) => {
                            const next = [...bachelorValues]
                            next[index] = event.target.value
                            setBachelorValues(next)
                            setPreview(null)
                          }}
                        />
                      </label>
                    ))}
                    <div className="demo-counts-head">
                      <span>Магистры: {sum(masterValues)}</span>
                      <button
                        onClick={() =>
                          setMasterValues(
                            evenCounts(Number(form.masters) || 0, 9).map(String),
                          )
                        }
                      >
                        Поровну
                      </button>
                    </div>
                    {archetypes.map((archetype, index) => (
                      <label key={`m-${archetype.name}`}>
                        <span>{archetype.localized}</span>
                        <input
                          value={masterValues[index] ?? '0'}
                          onChange={(event) => {
                            const next = [...masterValues]
                            next[index] = event.target.value
                            setMasterValues(next)
                            setPreview(null)
                          }}
                        />
                      </label>
                    ))}
                  </div>
                )}
                <p className="demo-note">
                  Итоги округляются вверх до целых групп. Кафедры и направления
                  сохраняются, вместимость аудиторий растёт вместе с группой.
                </p>
              </section>

              <section className="demo-section">
                <h3>Эмоции при рождении</h3>
                <div className="demo-grid">
                  <label>
                    Распределение
                    <select
                      value={form.emotionDist}
                      onChange={(event) =>
                        update(
                          'emotionDist',
                          event.target.value as EmotionDist,
                        )
                      }
                    >
                      <option value="Legacy">Legacy · −15…15</option>
                      <option value="Uniform">Uniform · равномерное</option>
                      <option value="Normal">Normal · нормальное</option>
                    </select>
                  </label>
                  <label>
                    Множитель
                    <input
                      value={form.emotionMultiplier}
                      onChange={(event) =>
                        update('emotionMultiplier', event.target.value)
                      }
                    />
                  </label>
                  {form.emotionDist !== 'Legacy' && (
                    <>
                      <label>
                        Min
                        <input
                          value={form.emotionMin}
                          onChange={(event) =>
                            update('emotionMin', event.target.value)
                          }
                        />
                      </label>
                      <label>
                        Max
                        <input
                          value={form.emotionMax}
                          onChange={(event) =>
                            update('emotionMax', event.target.value)
                          }
                        />
                      </label>
                    </>
                  )}
                  {form.emotionDist === 'Normal' && (
                    <>
                      <label>
                        Среднее
                        <input
                          value={form.emotionMean}
                          onChange={(event) =>
                            update('emotionMean', event.target.value)
                          }
                        />
                      </label>
                      <label>
                        σ
                        <input
                          value={form.emotionStd}
                          onChange={(event) =>
                            update('emotionStd', event.target.value)
                          }
                        />
                      </label>
                    </>
                  )}
                </div>
              </section>
            </>
          ) : (
            <section className="demo-section">
              <div className="demo-json-head">
                <h3>JSON запроса</h3>
                <button onClick={() => setJsonText(JSON_EXAMPLE)}>
                  Вставить пример
                </button>
              </div>
              <textarea
                className="demo-json"
                value={jsonText}
                spellCheck={false}
                onChange={(event) => {
                  setJsonText(event.target.value)
                  setPreview(null)
                }}
              />
              <p className="demo-note">
                Подходят старые ключи симулятора: <code>total_bac</code>,{' '}
                <code>total_mag</code>, <code>initial_relations_mode</code>,{' '}
                <code>emotion_dist</code>, <code>emotion_params</code>,{' '}
                <code>semesters</code>. Алиасы архетипов тоже понимаются.
              </p>
            </section>
          )}

          {(previewError || customMismatch || payloadError) && (
            <div className="wizard-error">
              {previewError || customMismatch || payloadError}
            </div>
          )}

          {preview && (
            <div className="demo-preview">
              <div className="demo-preview-grid">
                <span>Бакалавры</span>
                <strong>{preview.bachelors.toLocaleString('ru-RU')}</strong>
                <span>Магистры</span>
                <strong>{preview.masters.toLocaleString('ru-RU')}</strong>
                <span>Группа B / M</span>
                <strong>
                  {preview.bachelor_group_size} / {preview.master_group_size}
                </strong>
                <span>Дней</span>
                <strong>
                  {preview.days} из {preview.days_total}
                </strong>
                <span>Матрица отношений</span>
                <strong>{formatBytes(preview.estimated_relation_bytes)}</strong>
              </div>
              {preview.warnings.length > 0 && (
                <ul className="demo-warnings">
                  {preview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="agent-modal-foot demo-foot">
          <span className="demo-foot-note">
            Технический предохранитель, а не продуктовый лимит: сервер
            остановит слишком большой прогон и подскажет переменную окружения.
          </span>
          <button onClick={() => void runPreview()} disabled={previewing || busy}>
            {previewing ? 'Проверка…' : 'Проверить'}
          </button>
          <button
            className="primary"
            onClick={() => void startDemo()}
            disabled={busy || Boolean(payloadError) || Boolean(customMismatch)}
          >
            {busy ? 'Запуск…' : 'Запустить демо'}
          </button>
        </div>
        {startError && <div className="wizard-error demo-start-error">{startError}</div>}
      </div>
    </div>
  )
}
