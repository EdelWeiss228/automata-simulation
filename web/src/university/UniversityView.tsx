import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type RunSummary } from '../api'
import AgentInspector from './AgentInspector'
import CampusMap from './CampusMap'
import RunBuilder from './RunBuilder'
import { EMOTION_AXES } from './emotions'
import {
  SLOT_SEQUENCE,
  buildLayout,
  placeAgents,
  slotKey,
  slotLabel,
  type Slot,
} from './layout'
import type {
  RelationEdge,
  RelationGraphResponse,
  RelationsResponse,
  ViewerAgent,
  ViewerResponse,
  ViewerState,
} from './types'

interface UniversityViewProps {
  tokenRevision: number
  onOpenRuns: () => void
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']
const WEEKDAY_NAMES = [
  'воскресенье',
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
]
const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

function formatDate(viewer: ViewerState): string {
  if (!viewer.date) return '—'
  const day = String(viewer.date.day).padStart(2, '0')
  return `${day} ${MONTHS[viewer.date.month - 1]} ${viewer.date.year}`
}

function weekdayName(viewer: ViewerState): string {
  if (!viewer.weekday) return '—'
  const index = viewer.weekday_index ?? 1
  return WEEKDAY_NAMES[index] ?? viewer.weekday
}

function semesterStatus(viewer: ViewerState): string {
  if (!viewer.date) return '—'
  const { month, year } = viewer.date
  if (month === 7 || month === 8) return 'Летние каникулы'
  if (month >= 2 && month <= 6) return `Весенний семестр ${year}`
  return `Осенний семестр ${year}`
}

function slotShortLabel(slot: Slot): string {
  if (slot.kind === 'pair') return `${slot.pair + 1} пара`
  if (slot.kind === 'break') return 'перемена'
  if (slot.kind === 'gym') return 'спортзал'
  return 'конец дня'
}

function distribute(agents: ViewerAgent[]): Map<string, ViewerAgent[]> {
  const groups = new Map<string, ViewerAgent[]>()
  for (const agent of agents) {
    const list = groups.get(agent.group)
    if (list) {
      list.push(agent)
    } else {
      groups.set(agent.group, [agent])
    }
  }
  return groups
}

function ArchetypeBlock({
  title,
  total,
  items,
  accent,
}: {
  title: string
  total: number
  items: { name: string; localized: string; count: number }[]
  accent: string
}) {
  const max = Math.max(1, ...items.map((item) => item.count))
  return (
    <div className="uni-archetypes">
      <div className="uni-archetypes-head">
        <span>{title}</span>
        <strong>{total}</strong>
      </div>
      {items.map((item) => (
        <div className="uni-arch-row" key={item.name}>
          <span className="uni-arch-name">{item.localized}</span>
          <span className="uni-arch-bar">
            <span
              style={{
                width: `${(item.count / max) * 100}%`,
                background: accent,
              }}
            />
          </span>
          <span className="uni-arch-count">{item.count}</span>
        </div>
      ))}
    </div>
  )
}

export default function UniversityView({
  tokenRevision,
  onOpenRuns,
}: UniversityViewProps) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [runKey, setRunKey] = useState('')
  const [viewer, setViewer] = useState<ViewerState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [weekday, setWeekday] = useState(0)
  const [slotIndex, setSlotIndex] = useState(0)
  const [autoMode, setAutoMode] = useState<'day' | 'continuous' | null>(null)
  const [selected, setSelected] = useState<ViewerAgent | null>(null)
  const [inspecting, setInspecting] = useState<ViewerAgent | null>(null)
  const [showRelations, setShowRelations] = useState(true)
  const [relations, setRelations] = useState<RelationsResponse | null>(null)
  const [relationsError, setRelationsError] = useState('')
  const [graph, setGraph] = useState<RelationEdge[] | null>(null)
  const [graphError, setGraphError] = useState('')
  const [zoomPercent, setZoomPercent] = useState(100)
  const [builderOpen, setBuilderOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const data = await api<{ runs: RunSummary[] }>('/api/runs')
        if (cancelled) return
        setRuns(data.runs ?? [])
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : String(caught))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tokenRevision])

  useEffect(() => {
    if (runs.length === 0 || runKey) return
    const stored = window.localStorage.getItem('automata-university-run')
    const preferred =
      runs.find((run) => run.directory === stored) ??
      runs.find((run) => run.status === 'completed') ??
      runs[0]
    setRunKey(preferred.directory)
  }, [runKey, runs])

  const loadViewer = useCallback(async () => {
    if (!runKey) return
    setLoading(true)
    setError('')
    try {
      const data = await api<ViewerResponse>(
        `/api/runs/${encodeURIComponent(runKey)}/viewer`,
      )
      setViewer(data.viewer)
      const index = data.viewer.weekday_index ?? 1
      setWeekday(Math.min(5, Math.max(0, index - 1)))
      setSlotIndex(0)
      setSelected(null)
      setInspecting(null)
      setRelations(null)
      setGraph(null)
      setGraphError('')
      setShowRelations(true)
      setAutoMode(null)
    } catch (caught) {
      setViewer(null)
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setLoading(false)
    }
  }, [runKey])

  useEffect(() => {
    void loadViewer()
  }, [loadViewer, tokenRevision])

  useEffect(() => {
    if (!showRelations || !viewer) {
      setGraph(null)
      setGraphError('')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const data = await api<RelationGraphResponse>(
          `/api/runs/${encodeURIComponent(runKey)}/graph`,
        )
        if (!cancelled) {
          setGraph(data.edges ?? [])
          setGraphError('')
        }
      } catch (caught) {
        if (!cancelled) {
          setGraph(null)
          setGraphError(caught instanceof Error ? caught.message : String(caught))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [runKey, showRelations, viewer])

  useEffect(() => {
    if (!selected || !showRelations || !viewer) {
      setRelations(null)
      setRelationsError('')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const data = await api<RelationsResponse>(
          `/api/runs/${encodeURIComponent(runKey)}/relations/${selected.stable_id}`,
        )
        if (!cancelled) {
          setRelations(data)
          setRelationsError('')
        }
      } catch (caught) {
        if (!cancelled) {
          setRelations(null)
          setRelationsError(
            caught instanceof Error ? caught.message : String(caught),
          )
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [runKey, selected, showRelations, viewer])

  useEffect(() => {
    if (!autoMode) return
    const timer = window.setTimeout(
      () => {
        setSlotIndex((current) => {
          if (current >= SLOT_SEQUENCE.length - 1) {
            if (autoMode === 'day') {
              setAutoMode(null)
              return current
            }
            return 0
          }
          return current + 1
        })
      },
      autoMode === 'day' ? 780 : 420,
    )
    return () => window.clearTimeout(timer)
  }, [autoMode, slotIndex])

  const groups = useMemo(
    () => distribute(viewer?.agents ?? []),
    [viewer],
  )
  const layout = useMemo(
    () => buildLayout(viewer?.rooms ?? []),
    [viewer],
  )
  const slot = SLOT_SEQUENCE[slotIndex] ?? SLOT_SEQUENCE[0]
  const placed = useMemo(() => {
    if (!viewer) return []
    return placeAgents(layout, groups, viewer.schedules, weekday, slot, viewer.is_sunday)
  }, [groups, layout, slot, viewer, weekday])

  const activeRun = runs.find((run) => run.directory === runKey) ?? null
  const selectedOnMap = selected
    ? placed.some((item) => item.agent.stable_id === selected.stable_id)
    : false

  function chooseRun(directory: string) {
    setRunKey(directory)
    window.localStorage.setItem('automata-university-run', directory)
  }

  function nextSlot() {
    setSlotIndex((current) => (current + 1) % SLOT_SEQUENCE.length)
  }

  function resetView() {
    setAutoMode(null)
    setSlotIndex(0)
    setSelected(null)
    setInspecting(null)
    setRelations(null)
    const index = viewer?.weekday_index ?? 1
    setWeekday(Math.min(5, Math.max(0, index - 1)))
  }

  function selectAgent(agent: ViewerAgent | null) {
    setSelected(agent)
    setRelations(null)
    if (!agent) setInspecting(null)
  }

  return (
    <div className="university">
      <div className="uni-head">
        <div>
          <div className="eyebrow">визуализация · v3 · read-only</div>
          <h2>Университет: карта кампуса</h2>
          <p>
            Снимок состояния после прогона. Расписание, аудитории, коридор и
            три секции спортзала — как в исходном Tkinter-интерфейсе.
          </p>
        </div>
        <div className="uni-head-actions">
          <label>
            Прогон
            <select
              value={runKey}
              onChange={(event) => chooseRun(event.target.value)}
            >
              {runs.map((run) => (
                <option key={run.directory} value={run.directory}>
                  {run.run_number} · {run.scenario_name} · {run.status}
                </option>
              ))}
            </select>
          </label>
          <button onClick={onOpenRuns}>Все прогоны</button>
        </div>
      </div>

      {error && <div className="wizard-error">{error}</div>}
      {loading && <div className="uni-loading">Загрузка снимка и расписаний…</div>}

      {viewer && (
        <div className="uni-layout">
          <div className="uni-map-column">
            <div className="uni-schedule-bar">
              <div className="uni-weekdays">
                {WEEKDAYS.map((label, index) => (
                  <button
                    key={label}
                    className={weekday === index ? 'active' : ''}
                    onClick={() => {
                      setWeekday(index)
                      setAutoMode(null)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="uni-snapshot">
                Последний день: {weekdayName(viewer)}, {formatDate(viewer)}
              </div>
            </div>

            <CampusMap
              layout={layout}
              placed={placed}
              selected={selected}
              graphEdges={graph}
              showRelations={showRelations}
              onToggleRelations={() => setShowRelations((value) => !value)}
              focusKey={`${runKey}:${slotKey(slot)}:${weekday}`}
              slot={slot}
              onSelect={selectAgent}
              onOpenInspector={(agent) => {
                setSelected(agent)
                setInspecting(agent)
              }}
              onZoomChange={setZoomPercent}
            />
          </div>

          <aside className="uni-side">
            <div className="uni-side-title">ПАРАМЕТРЫ СРЕДЫ</div>
            <div className="uni-date">{formatDate(viewer)}</div>
            <div className="uni-acad">{semesterStatus(viewer)}</div>
            <div className="uni-slot">{slotLabel(slot).toUpperCase()}</div>
            <div className="uni-weekday-caption">
              {WEEKDAYS[weekday]} · масштаб {zoomPercent}%
            </div>

            <button className="uni-button green" onClick={nextSlot}>
              СЛЕДУЮЩИЙ ТАКТ »
            </button>
            <div className="uni-auto-row">
              <button
                className={`uni-button purple ${autoMode === 'day' ? 'active' : ''}`}
                onClick={() =>
                  setAutoMode((current) => (current === 'day' ? null : 'day'))
                }
              >
                {autoMode === 'day' ? 'ПАУЗА' : 'АВТО: 1 ДЕНЬ'}
              </button>
              <button
                className={`uni-button blue ${autoMode === 'continuous' ? 'active' : ''}`}
                onClick={() =>
                  setAutoMode((current) =>
                    current === 'continuous' ? null : 'continuous',
                  )
                }
              >
                {autoMode === 'continuous' ? 'ПАУЗА' : 'АВТО: НЕПРЕРЫВНО'}
              </button>
            </div>
            <button className="uni-button gray" onClick={resetView}>
              СБРОСИТЬ ВИД
            </button>

            <div className="uni-stats">
              <span title="Агенты, для которых в текущем такте есть место в аудитории, коридоре или спортзале">
                На местах: <strong>{placed.length}</strong> из{' '}
                {viewer.agents_total}
              </span>
              <span>
                Связей в снимке: <strong>{viewer.relation_edges}</strong>
              </span>
              <span>
                Контактов за прогон:{' '}
                <strong>{activeRun?.interactions.toLocaleString('ru-RU') ?? '—'}</strong>
              </span>
            </div>
            {graphError && <div className="uni-relations-error">{graphError}</div>}

            <div className="uni-slot-grid">
              {SLOT_SEQUENCE.map((item, index) => (
                <button
                  key={`${item.kind}-${item.kind === 'pair' ? item.pair : ''}`}
                  className={slotIndex === index ? 'active' : ''}
                  onClick={() => {
                    setSlotIndex(index)
                    setAutoMode(null)
                  }}
                >
                  {slotShortLabel(item)}
                </button>
              ))}
            </div>

            <div className="uni-side-title">УПРАВЛЕНИЕ</div>
            {selected ? (
              <div className="uni-selected">
                <div className="uni-selected-name">{selected.name}</div>
                <div className="uni-selected-meta">
                  {selected.string_id} · {selected.group}
                </div>
                <div className="uni-selected-arch">
                  {selected.archetype_localized} ·{' '}
                  {selected.degree === 'Bachelor' ? 'бакалавриат' : 'магистратура'}
                  {selectedOnMap ? '' : ' · вне кампуса'}
                </div>
                <div className="uni-selected-actions">
                  <button onClick={() => setInspecting(selected)}>
                    Открыть карточку
                  </button>
                  <button
                    className={showRelations ? 'active' : ''}
                    onClick={() => setShowRelations((value) => !value)}
                  >
                    {showRelations ? 'Скрыть связи' : 'Связи на карте'}
                  </button>
                </div>
                {relationsError && (
                  <div className="uni-relations-error">{relationsError}</div>
                )}
                {showRelations && relations && (
                  <div className="uni-relations-note">
                    У агента {relations.relations.length} связей; на карте —
                    контакты текущего такта, полный список — в карточке.
                  </div>
                )}
              </div>
            ) : (
              <div className="uni-hint">
                Кликните по точке, чтобы выбрать агента, затем нажмите
                «Открыть карточку». Двойной клик по точке открывает карточку
                сразу: эмоции, архетип и реляционные функции.
              </div>
            )}

            <div className="uni-side-title uni-side-title-action">
              <span>ПАРАМЕТРЫ ЗАПУСКА</span>
              <button onClick={() => setBuilderOpen(true)}>
                Собрать команду
              </button>
            </div>
            <div className="uni-kv">
              <span>Сценарий</span>
              <strong>{viewer.scenario_name}</strong>
            </div>
            <div className="uni-kv">
              <span>Seed</span>
              <strong>{viewer.seed}</strong>
            </div>
            <div className="uni-kv">
              <span>Начальный год</span>
              <strong>{viewer.start_year}</strong>
            </div>
            <div className="uni-kv">
              <span>Магистратура</span>
              <strong>{Math.round(viewer.master_chance * 100)}%</strong>
            </div>
            <div className="uni-kv">
              <span>Инициализация</span>
              <strong>{viewer.init_mode}</strong>
            </div>
            <div className="uni-kv">
              <span>Дней / семестр</span>
              <strong>
                {viewer.days_completed} / {viewer.semester_index ?? '—'}
              </strong>
            </div>

            <div className="uni-side-title">СОСТАВ КОЛЛЕКТИВА</div>
            <ArchetypeBlock
              title="БАКАЛАВРИАТ"
              total={viewer.bachelors}
              items={viewer.bachelor_archetypes}
              accent="#f1c40f"
            />
            <ArchetypeBlock
              title="МАГИСТРАТУРА"
              total={viewer.masters}
              items={viewer.master_archetypes}
              accent="#f39c12"
            />

            <div className="uni-side-title">ЛЕГЕНДА: ЗОНЫ</div>
            <div className="uni-legend">
              {[
                ['Лекция', '#e3f2fd'],
                ['Семинар', '#e8f5e9'],
                ['Спортзал', '#fff3e0'],
                ['Коридор', '#f5f5f5'],
              ].map(([label, color]) => (
                <span key={label}>
                  <i style={{ background: color }} />
                  {label}
                </span>
              ))}
            </div>

            <div className="uni-side-title">ЛЕГЕНДА: ЭМОЦИИ</div>
            <div className="uni-emotion-legend">
              {EMOTION_AXES.map((axis) => (
                <div key={axis.key}>
                  <i style={{ background: axis.negativeColor }} />
                  <span>{axis.negative}</span>
                  <em>—</em>
                  <span>{axis.positive}</span>
                  <i style={{ background: axis.positiveColor }} />
                </div>
              ))}
            </div>

            <div className="uni-side-title">ЛЕГЕНДА: СВЯЗИ</div>
            <div className="uni-edge-legend">
              <span>
                <i className="success" /> успех
              </span>
              <span>
                <i className="refusal" /> отказ
              </span>
              <span>
                <i className="failure" /> неудача
              </span>
              <em>
                цвет — результат контакта; связи строятся по рассадке текущего
                такта
              </em>
            </div>

            <button className="uni-button outline" onClick={onOpenRuns}>
              Отчёты и манифесты прогона
            </button>
          </aside>
        </div>
      )}

      {inspecting && viewer && (
        <AgentInspector
          viewer={viewer}
          agent={inspecting}
          runKey={runKey}
          onClose={() => setInspecting(null)}
        />
      )}

      <RunBuilder
        open={builderOpen}
        initialRunNumber={activeRun?.run_number ?? viewer?.run_number ?? null}
        onClose={() => setBuilderOpen(false)}
      />
    </div>
  )
}
