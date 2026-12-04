import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api, post, type RunSummary } from '../api'
import AgentInspector from './AgentInspector'
import CampusMap from './CampusMap'
import DemoModal from './DemoModal'
import RunBuilder from './RunBuilder'
import { EMOTION_AXES } from './emotions'
import {
  SLOT_SEQUENCE,
  buildLayout,
  placeAgents,
  placeTraceAgents,
  slotKey,
  slotLabel,
  type Slot,
} from './layout'
import type {
  DayTrace,
  RelationEdge,
  RelationGraphResponse,
  RelationsResponse,
  SessionInfo,
  SessionResponse,
  TraceResponse,
  ViewerAgent,
  ViewerCalendarDay,
  ViewerResponse,
  ViewerState,
} from './types'

interface UniversityViewProps {
  tokenRevision: number
  onOpenRuns: () => void
  initialRun?: string | null
  initialDay?: number | null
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
  if (!viewer.date) return 'начальное состояние'
  const day = String(viewer.date.day).padStart(2, '0')
  return `${day} ${MONTHS[viewer.date.month - 1]} ${viewer.date.year}`
}

function weekdayName(viewer: ViewerState): string {
  if (!viewer.weekday) return '—'
  const index = viewer.weekday_index ?? 1
  return WEEKDAY_NAMES[index] ?? viewer.weekday
}

function semesterStatus(viewer: ViewerState): string {
  if (!viewer.date) return 'до первого учебного дня'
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

function findRun(runs: RunSummary[], key: string | null | undefined): RunSummary | null {
  if (!key) return null
  const needle = key.trim().toLowerCase()
  return (
    runs.find(
      (run) =>
        run.directory.toLowerCase() === needle ||
        String(run.run_number) === needle ||
        run.run_id.toLowerCase() === needle ||
        run.scenario_name.toLowerCase() === needle,
    ) ?? null
  )
}

function dateInputValue(viewer: ViewerState): string {
  if (!viewer.date) return ''
  return `${viewer.date.year}-${String(viewer.date.month).padStart(2, '0')}-${String(
    viewer.date.day,
  ).padStart(2, '0')}`
}

function calendarDateValue(day: ViewerCalendarDay): string {
  return `${day.year}-${String(day.month).padStart(2, '0')}-${String(
    day.day_of_month,
  ).padStart(2, '0')}`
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
  initialRun = null,
  initialDay = null,
}: UniversityViewProps) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [runKey, setRunKey] = useState('')
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [viewer, setViewer] = useState<ViewerState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [weekday, setWeekday] = useState(0)
  const [slotIndex, setSlotIndex] = useState(0)
  const [slotAuto, setSlotAuto] = useState<'once' | 'loop' | null>(null)
  const [dayAuto, setDayAuto] = useState(false)
  const [sessionBusy, setSessionBusy] = useState(false)
  const [selected, setSelected] = useState<ViewerAgent | null>(null)
  const [inspecting, setInspecting] = useState<ViewerAgent | null>(null)
  const [showRelations, setShowRelations] = useState(true)
  const [relations, setRelations] = useState<RelationsResponse | null>(null)
  const [relationsError, setRelationsError] = useState('')
  const [graph, setGraph] = useState<RelationEdge[] | null>(null)
  const [graphError, setGraphError] = useState('')
  const [trace, setTrace] = useState<DayTrace | null>(null)
  const [traceState, setTraceState] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle',
  )
  const [traceError, setTraceError] = useState('')
  const [focusedRoom, setFocusedRoom] = useState<string | null>(null)
  const [zoomPercent, setZoomPercent] = useState(100)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [demoOpen, setDemoOpen] = useState(false)
  const [jumpDay, setJumpDay] = useState('')
  const [scrubDay, setScrubDay] = useState(0)
  const initialDayRef = useRef<number | null>(initialDay)
  const runsRef = useRef<RunSummary[]>([])

  runsRef.current = runs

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
    if (session || runs.length === 0 || runKey) return
    const preferred =
      findRun(runs, initialRun) ??
      findRun(runs, window.localStorage.getItem('automata-university-run')) ??
      runs.find((run) => run.status === 'completed') ??
      runs[0]
    if (preferred) setRunKey(preferred.directory)
  }, [initialRun, runKey, runs, session])

  const applyViewerState = useCallback(
    (next: ViewerState, resetMoment: boolean) => {
      setViewer(next)
      setScrubDay(next.days_completed)
      const index = next.weekday_index ?? 1
      if (resetMoment) {
        setWeekday(Math.min(5, Math.max(0, index - 1)))
        setSlotIndex(0)
        setSlotAuto(null)
        setSelected(null)
        setInspecting(null)
        setRelations(null)
        setGraph(null)
        setGraphError('')
        setRelationsError('')
      } else if (index >= 1 && index <= 6) {
        setWeekday(index - 1)
      }
    },
    [],
  )

  const applySession = useCallback(
    (data: SessionResponse, resetMoment: boolean) => {
      setSession(data.session)
      applyViewerState(data.viewer, resetMoment)
    },
    [applyViewerState],
  )

  const openRun = useCallback(
    async (key: string) => {
      const run = runsRef.current.find((item) => item.directory === key)
      setLoading(true)
      setError('')
      setNotice('')
      setDayAuto(false)
      setSession(null)
      setViewer(null)
      const requestedDay = initialDayRef.current ?? undefined
      initialDayRef.current = null
      try {
        if (run?.status === 'completed') {
          try {
            const data = await post<SessionResponse>(
              `/api/runs/${encodeURIComponent(key)}/session`,
              requestedDay !== undefined ? { day: requestedDay } : {},
            )
            applySession(data, true)
            if (data.session.kind === 'history') {
              setNotice(
                'Точный replay: выбранный день восстанавливается из чекпоинтов и совпадает с финальным хешем.',
              )
            }
            return
          } catch (caught) {
            if (!(caught instanceof ApiError) || caught.status !== 409) {
              throw caught
            }
            setNotice(
              'История для этого прогона ещё не собрана — показан финальный снимок. Запустите automata-cli history, чтобы включить календарь.',
            )
          }
        }
        const data = await api<ViewerResponse>(
          `/api/runs/${encodeURIComponent(key)}/viewer`,
        )
        setSession(null)
        applyViewerState(data.viewer, true)
      } catch (caught) {
        setViewer(null)
        setSession(null)
        setError(caught instanceof Error ? caught.message : String(caught))
      } finally {
        setLoading(false)
      }
    },
    [applySession, applyViewerState],
  )

  useEffect(() => {
    if (!runKey) return
    void openRun(runKey)
    // `runs` is read through a ref: reopening on every poll would drop a demo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRun, runKey, tokenRevision])

  const stepSession = useCallback(
    async (body: { day?: number; direction?: 'prev' | 'next'; days?: number }) => {
      if (!session) return
      setSessionBusy(true)
      setError('')
      try {
        const data = await post<SessionResponse>(
          `/api/sessions/${encodeURIComponent(session.id)}/step`,
          body,
        )
        applySession(data, false)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught))
        setDayAuto(false)
      } finally {
        setSessionBusy(false)
      }
    },
    [applySession, session],
  )

  useEffect(() => {
    if (!dayAuto || !session || !viewer) return
    if (viewer.days_completed >= viewer.days_total) {
      setDayAuto(false)
      return
    }
    if (sessionBusy) return
    const timer = window.setTimeout(() => {
      void stepSession({
        day: Math.min(viewer.days_completed + 1, viewer.days_total),
      })
    }, 820)
    return () => window.clearTimeout(timer)
  }, [dayAuto, session, sessionBusy, stepSession, viewer])

  const sourceBase = session
    ? `/api/sessions/${encodeURIComponent(session.id)}`
    : runKey
      ? `/api/runs/${encodeURIComponent(runKey)}`
      : ''
  const sessionId = session?.id ?? null
  const viewedDay = viewer?.days_completed ?? null

  useEffect(() => {
    if (!sessionId || viewedDay === null) {
      setTrace(null)
      setTraceState('idle')
      setTraceError('')
      return
    }
    let cancelled = false
    setTrace(null)
    setTraceState('loading')
    setTraceError('')
    void (async () => {
      try {
        const data = await api<TraceResponse>(
          `/api/sessions/${encodeURIComponent(sessionId)}/trace?day=${viewedDay}`,
        )
        if (cancelled) return
        if (data.trace.day !== viewedDay) {
          throw new Error(
            `сервер вернул trace дня ${data.trace.day} вместо ${viewedDay}`,
          )
        }
        setTrace(data.trace)
        setTraceState('ready')
      } catch (caught) {
        if (cancelled) return
        setTrace(null)
        setTraceState('error')
        setTraceError(caught instanceof Error ? caught.message : String(caught))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionId, tokenRevision, viewedDay])

  useEffect(() => {
    if (!showRelations || !viewer || !sourceBase || !focusedRoom) {
      setGraph(null)
      setGraphError('')
      return
    }
    if (traceState === 'ready' || traceState === 'loading') {
      setGraph(null)
      setGraphError('')
      return
    }
    if (viewer.agents_total > 3_000) {
      setGraph(null)
      setGraphError(
        'Связи на карте отключены для населения больше 3 000: полный граф слишком тяжёлый. Карточка агента покажет его личные связи.',
      )
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const data = await api<RelationGraphResponse>(`${sourceBase}/graph`)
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
  }, [focusedRoom, sourceBase, showRelations, traceState, viewer])

  useEffect(() => {
    if (!selected || !showRelations || !viewer || !sourceBase) {
      setRelations(null)
      setRelationsError('')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const data = await api<RelationsResponse>(
          `${sourceBase}/relations/${selected.stable_id}`,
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
  }, [selected, showRelations, sourceBase, viewer])

  useEffect(() => {
    if (!slotAuto) return
    const timer = window.setTimeout(
      () => {
        setSlotIndex((current) => {
          if (current >= SLOT_SEQUENCE.length - 1) {
            if (slotAuto === 'once') {
              setSlotAuto(null)
              return current
            }
            return 0
          }
          return current + 1
        })
      },
      slotAuto === 'once' ? 780 : 420,
    )
    return () => window.clearTimeout(timer)
  }, [slotAuto, slotIndex])

  const groups = useMemo(() => distribute(viewer?.agents ?? []), [viewer])
  const layout = useMemo(
    () => buildLayout(viewer?.rooms ?? [], viewer?.start_year),
    [viewer],
  )
  const slot = SLOT_SEQUENCE[slotIndex] ?? SLOT_SEQUENCE[0]
  const slotId = slotIndex + 1
  const traceReady = traceState === 'ready' && trace !== null
  const traceSlot = traceReady
    ? (trace.slots.find((item) => item.slot_id === slotId) ?? null)
    : null
  const traceContacts = traceReady ? (traceSlot?.contacts ?? []) : null
  const placed = useMemo(() => {
    if (!viewer) return []
    // While the exact trace is being replayed, showing the schedule-based
    // approximation would briefly put agents in the wrong seats.
    if (session && traceState !== 'ready' && traceState !== 'error') return []
    if (traceReady) {
      return placeTraceAgents(layout, viewer.agents, traceSlot?.rooms ?? [])
    }
    return placeAgents(
      layout,
      groups,
      viewer.schedules,
      weekday,
      slot,
      viewer.is_sunday,
    )
  }, [
    groups,
    layout,
    session,
    slot,
    traceReady,
    traceSlot,
    traceState,
    viewer,
    weekday,
  ])

  const activeRun = runs.find((run) => run.directory === runKey) ?? null
  const statsRun = !session || session.kind === 'history' ? activeRun : null
  const selectedOnMap = selected
    ? placed.some((item) => item.agent.stable_id === selected.stable_id)
    : false
  const calendar = viewer?.calendar ?? []
  const currentDay = viewer?.days_completed ?? 0
  const daysTotal = viewer?.days_total ?? calendar.length
  const canSeek = Boolean(session)
  const dateMin = calendar[0] ? calendarDateValue(calendar[0]) : undefined
  const dateMax = calendar[calendar.length - 1]
    ? calendarDateValue(calendar[calendar.length - 1])
    : undefined

  function chooseRun(directory: string) {
    if (!directory) return
    setRunKey(directory)
    window.localStorage.setItem('automata-university-run', directory)
    const url = new URL(window.location.href)
    url.hash = `university?run=${encodeURIComponent(directory)}`
    window.history.replaceState(null, '', url)
  }

  function goToDay(target: number) {
    if (!viewer) return
    const clamped = Math.max(0, Math.min(viewer.days_total, Math.round(target)))
    if (!session) {
      if (clamped !== viewer.days_completed) {
        setError(
          'Календарь доступен для прогонов с собранной историей. Финальный снимок показывает только последний день.',
        )
      }
      return
    }
    if (clamped === viewer.days_completed) return
    setDayAuto(false)
    void stepSession({ day: clamped })
  }

  function jumpToTypedDay() {
    const parsed = Number(jumpDay.replace(',', '.'))
    if (!Number.isFinite(parsed)) {
      setError('День должен быть числом')
      return
    }
    goToDay(parsed)
  }

  function jumpToDate(value: string) {
    if (!value) return
    const [year, month, day] = value.split('-').map(Number)
    const found = calendar.find(
      (item) =>
        item.year === year && item.month === month && item.day_of_month === day,
    )
    if (!found) {
      setError('Этой даты нет в учебном календаре прогона')
      return
    }
    goToDay(found.day)
  }

  function nextSlot() {
    setSlotIndex((current) => (current + 1) % SLOT_SEQUENCE.length)
  }

  function resetView() {
    setSlotAuto(null)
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

  function handleDemoStarted(data: SessionResponse) {
    setDayAuto(false)
    setError('')
    setLoading(false)
    setRunKey('')
    const url = new URL(window.location.href)
    url.hash = 'university'
    window.history.replaceState(null, '', url)
    applySession(data, true)
    setNotice(
      `Демо запущено: ${data.session.agents_total.toLocaleString(
        'ru-RU',
      )} агентов, ${data.session.days_total} дней. Всё считается в памяти и никуда не записывается.`,
    )
  }

  return (
    <div className="university">
      <div className="uni-head">
        <div>
          <div className="eyebrow">
            визуализация · v3 ·{' '}
            {session
              ? session.kind === 'history'
                ? 'точный replay'
                : 'демо в памяти'
              : 'финальный снимок'}
          </div>
          <h2>Университет: живой кампус</h2>
          <p>
            Любой день завершённого прогона, расписание недели и такты учебного
            дня. Демо считает население в памяти и не пишет в ClickHouse, CSV
            или <code>data/v3</code>.
          </p>
        </div>
        <div className="uni-head-actions">
          <label>
            Прогон
            <select
              value={runKey}
              onChange={(event) => chooseRun(event.target.value)}
            >
              {session?.kind === 'demo' && (
                <option value="">{session.label} · демо</option>
              )}
              {runs.length === 0 && session?.kind !== 'demo' && (
                <option value="">нет прогонов</option>
              )}
              {runs.map((run) => (
                <option key={run.directory} value={run.directory}>
                  {run.run_number} · {run.scenario_name} · {run.status}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" onClick={() => setDemoOpen(true)}>
            Свой прогон
          </button>
          <button onClick={onOpenRuns}>Все прогоны</button>
        </div>
      </div>

      {notice && <div className="uni-notice">{notice}</div>}
      {error && <div className="wizard-error">{error}</div>}
      {loading && <div className="uni-loading">Загрузка снимка и расписаний…</div>}

      {viewer && (
        <div className="uni-layout">
          <div className="uni-map-column">
            <div className="uni-calendar">
              <div className="uni-calendar-nav">
                <button
                  className="uni-calendar-arrow"
                  disabled={!canSeek || currentDay <= 0 || sessionBusy}
                  onClick={() => goToDay(currentDay - 1)}
                  title="Предыдущий день"
                >
                  ‹
                </button>
                <div className="uni-calendar-day">
                  <strong>
                    День {currentDay} <span>/ {daysTotal}</span>
                  </strong>
                  <em>
                    {formatDate(viewer)} · {weekdayName(viewer)}
                  </em>
                </div>
                <button
                  className="uni-calendar-arrow"
                  disabled={!canSeek || currentDay >= daysTotal || sessionBusy}
                  onClick={() => goToDay(currentDay + 1)}
                  title="Следующий день"
                >
                  ›
                </button>
              </div>

              <input
                className="uni-calendar-range"
                type="range"
                min={0}
                max={Math.max(0, daysTotal)}
                value={scrubDay}
                disabled={!canSeek}
                onChange={(event) => setScrubDay(Number(event.target.value))}
                onPointerUp={() => goToDay(scrubDay)}
                onKeyUp={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    goToDay(scrubDay)
                  }
                }}
              />

              <div className="uni-calendar-jump">
                <label>
                  День
                  <input
                    className="uni-day-input"
                    value={jumpDay}
                    placeholder={String(currentDay)}
                    onChange={(event) => setJumpDay(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') jumpToTypedDay()
                    }}
                  />
                </label>
                <button onClick={jumpToTypedDay} disabled={!canSeek}>
                  Перейти
                </button>
                <label>
                  Дата
                  <input
                    type="date"
                    value={dateInputValue(viewer)}
                    min={dateMin}
                    max={dateMax}
                    disabled={!canSeek}
                    onChange={(event) => jumpToDate(event.target.value)}
                  />
                </label>
                <button
                  className={`uni-day-auto ${dayAuto ? 'active' : ''}`}
                  disabled={!canSeek || currentDay >= daysTotal}
                  onClick={() => setDayAuto((value) => !value)}
                >
                  {dayAuto ? 'Пауза' : 'Авто ▶'}
                </button>
                {sessionBusy && <span className="uni-calendar-busy">…</span>}
              </div>

              <div className="uni-calendar-note">
                {session
                  ? session.kind === 'history'
                    ? 'точный replay из чекпоинтов · совпадает с финальным хешем'
                    : 'демо · расчёт в памяти, без записи'
                  : 'финальный снимок · для календаря нужна история прогона'}
              </div>
            </div>

            <div className="uni-schedule-bar">
              <div className="uni-weekdays">
                {WEEKDAYS.map((label, index) => (
                  <button
                    key={label}
                    className={weekday === index ? 'active' : ''}
                    onClick={() => {
                      setWeekday(index)
                      setSlotAuto(null)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="uni-snapshot">
                Расписание: {WEEKDAYS[weekday]} · {formatDate(viewer)}
              </div>
            </div>

            <CampusMap
              layout={layout}
              placed={placed}
              selected={selected}
              graphEdges={graph}
              traceContacts={traceContacts}
              showRelations={showRelations}
              onToggleRelations={() => setShowRelations((value) => !value)}
              focusKey={`${sourceBase}:${viewer.days_completed}:${slotKey(slot)}:${weekday}`}
              slot={slot}
              onSelect={selectAgent}
              onOpenInspector={(agent) => {
                setSelected(agent)
                setInspecting(agent)
              }}
              onZoomChange={setZoomPercent}
              onFocusChange={setFocusedRoom}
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
                className={`uni-button purple ${slotAuto === 'once' ? 'active' : ''}`}
                onClick={() =>
                  setSlotAuto((current) => (current === 'once' ? null : 'once'))
                }
              >
                {slotAuto === 'once' ? 'ПАУЗА' : 'АВТО: 1 ДЕНЬ'}
              </button>
              <button
                className={`uni-button blue ${slotAuto === 'loop' ? 'active' : ''}`}
                onClick={() =>
                  setSlotAuto((current) => (current === 'loop' ? null : 'loop'))
                }
              >
                {slotAuto === 'loop' ? 'ПАУЗА' : 'АВТО: НЕПРЕРЫВНО'}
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
                <strong>
                  {statsRun?.interactions.toLocaleString('ru-RU') ?? '—'}
                </strong>
              </span>
            </div>
            {traceError && session && (
              <div className="uni-relations-error">
                Точная рассадка недоступна: {traceError}. Показана
                приблизительная схема по расписанию.
              </div>
            )}
            {traceState === 'loading' && session && (
              <div className="uni-relations-note">
                Восстанавливаю точные места и контакты такта из replay дня…
              </div>
            )}
            {graphError && <div className="uni-relations-error">{graphError}</div>}
            {viewer.agents_total > 3_000 &&
              showRelations &&
              (!session || traceState === 'error') && (
                <div className="uni-relations-note">
                  На карте показаны только счётчики: полный граф для{' '}
                  {viewer.agents_total.toLocaleString('ru-RU')} агентов
                  отключён, личные связи доступны в карточке.
                </div>
              )}

            <div className="uni-slot-grid">
              {SLOT_SEQUENCE.map((item, index) => (
                <button
                  key={`slot-${index}-${slotKey(item)}`}
                  className={slotIndex === index ? 'active' : ''}
                  onClick={() => {
                    setSlotIndex(index)
                    setSlotAuto(null)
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
                    У агента {relations.relations.length} связей; на карте —{' '}
                    {traceReady
                      ? 'точные контакты текущего такта'
                      : 'приблизительные контакты текущего такта'}
                    , полный список — в карточке.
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
              <span>Источник</span>
              <strong>
                {session
                  ? session.kind === 'history'
                    ? 'история · replay'
                    : 'демо · RAM'
                  : 'финальный снимок'}
              </strong>
            </div>
            {session && (
              <div className="uni-kv">
                <span>День</span>
                <strong>
                  {session.day} / {session.days_total}
                </strong>
              </div>
            )}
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
                {traceReady
                  ? 'цвет — реальный результат контакта; места и связи восстановлены replay’ем дня'
                  : session
                    ? traceState === 'loading'
                      ? 'восстанавливаю точную рассадку такта…'
                      : 'точная рассадка недоступна — показана схема по расписанию'
                    : 'приблизительная схема: для точных мест нужна история прогона'}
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
          sourceBase={sourceBase}
          onClose={() => setInspecting(null)}
        />
      )}

      <DemoModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        onStarted={handleDemoStarted}
      />

      <RunBuilder
        open={builderOpen}
        initialRunNumber={activeRun?.run_number ?? viewer?.run_number ?? null}
        onClose={() => setBuilderOpen(false)}
      />
    </div>
  )
}
