import { useEffect, useMemo, useRef, useState } from 'react'
import { emotionColor } from './emotions'
import { buildFocusScene, placeFocusAgents } from './focus'
import {
  buildInteractions,
  traceInteractionLines,
  type InteractionLine,
} from './interactions'
import type { CampusLayout, PlacedAgent, RoomBox, Slot } from './layout'
import { COHORTS, cohortKey, slotLabel } from './layout'
import type { RelationEdge, TraceContact, ViewerAgent } from './types'

interface CampusMapProps {
  layout: CampusLayout
  placed: PlacedAgent[]
  selected: ViewerAgent | null
  graphEdges: RelationEdge[] | null
  traceContacts: TraceContact[] | null
  showRelations: boolean
  onToggleRelations: () => void
  focusKey: string
  slot: Slot
  onSelect: (agent: ViewerAgent | null) => void
  onOpenInspector: (agent: ViewerAgent) => void
  onZoomChange: (percent: number) => void
  onFocusChange?: (roomId: string | null) => void
}

interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

interface HoverState {
  x: number
  y: number
  agent: ViewerAgent
}

interface StageSize {
  width: number
  height: number
}

type Level = 'campus' | 'faculty' | 'masters' | 'direction' | 'room'
type CohortFilter = 'all' | string
type KindFilter = 'all' | 'Lecture' | 'Seminar'

const MASTER_DIRECTIONS = ['ММ', 'ПМ', 'ПО', 'ЭкМ', 'РМ', 'ГП']

const ROOM_COLORS: Record<string, { fill: string; stroke: string }> = {
  Lecture: { fill: '#e3f2fd', stroke: '#2196f3' },
  Seminar: { fill: '#e8f5e9', stroke: '#4caf50' },
  Corridor: { fill: '#f5f5f5', stroke: '#cfd8dc' },
  Gym: { fill: '#fff3e0', stroke: '#ff9800' },
}

const OVERVIEW = { x: 24, y: 24, width: 1200, height: 700 }
const OVERVIEW_CARD = { width: 180, height: 566, gap: 14, x: 24, y: 78 }
const STREAM_CELL = { width: 340, height: 268, gapX: 18 }
const FACULTY_ROW_GAP = 36
const FACULTY_VIEW = {
  x: 42,
  y: 88,
  cols: 3,
  width: 42 + 3 * STREAM_CELL.width + 2 * STREAM_CELL.gapX + 24,
  height: 88 + 2 * STREAM_CELL.height + FACULTY_ROW_GAP + 24,
}
const MASTER_CARD = { width: 340, height: 188, gapX: 18, gapY: 18 }
const MASTERS_VIEW = {
  x: 42,
  y: 84,
  cols: 3,
  width: 42 + 3 * MASTER_CARD.width + 2 * MASTER_CARD.gapX + 24,
  height: 84 + 2 * MASTER_CARD.height + MASTER_CARD.gapY + 24,
}
const DIRECTION_VIEW = {
  x: 42,
  y: 84,
  width: MASTERS_VIEW.width,
  height: 560,
}
const DIRECTION_ROOM = { width: 525, height: 50, gapX: 16, gapY: 10 }
const DIRECTION_ROOM_COLS = 2

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function contactsLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} контакт`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} контакта`
  }
  return `${count} контактов`
}

function mastersLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} магистрант`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} магистранта`
  }
  return `${count} магистрантов`
}

function roomsLabel(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return `${count} аудитория`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return `${count} аудитории`
  }
  return `${count} аудиторий`
}

function fitBounds(bounds: Bounds, aspect: number): ViewBox {
  const width = Math.max(bounds.width, bounds.height * aspect)
  const height = width / aspect
  return {
    x: bounds.x + bounds.width / 2 - width / 2,
    y: bounds.y + bounds.height / 2 - height / 2,
    width,
    height,
  }
}

export default function CampusMap({
  layout,
  placed,
  selected,
  graphEdges,
  traceContacts,
  showRelations,
  onToggleRelations,
  focusKey,
  slot,
  onSelect,
  onOpenInspector,
  onZoomChange,
  onFocusChange,
}: CampusMapProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<{
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const movedRef = useRef(false)
  const [stageSize, setStageSize] = useState<StageSize>({ width: 0, height: 0 })
  const [viewBox, setViewBox] = useState<ViewBox>({
    x: 0,
    y: 0,
    width: OVERVIEW.width,
    height: OVERVIEW.height,
  })
  const [level, setLevel] = useState<Level>('campus')
  const [faculty, setFaculty] = useState<string | null>(null)
  const [directionFilter, setDirectionFilter] = useState<string | null>(null)
  const [roomId, setRoomId] = useState<string | null>(null)
  const [cohortFilter, setCohortFilter] = useState<CohortFilter>('all')
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [hover, setHover] = useState<HoverState | null>(null)

  const aspect =
    stageSize.width > 0 && stageSize.height > 0
      ? stageSize.width / stageSize.height
      : OVERVIEW.width / OVERVIEW.height

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect || rect.width <= 0 || rect.height <= 0) return
      setStageSize({ width: rect.width, height: rect.height })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  const academicBoxes = useMemo(
    () =>
      layout.boxes.filter(
        (box) => box.room.kind === 'Lecture' || box.room.kind === 'Seminar',
      ),
    [layout],
  )

  const facultyBoxes = useMemo(
    () =>
      faculty
        ? academicBoxes.filter((box) => box.faculty === faculty)
        : [],
    [academicBoxes, faculty],
  )

  const facultyDisplayBoxes = useMemo(() => {
    if (!faculty) return facultyBoxes
    const streamOrigins = new Map<number, { x: number; y: number }>()
    for (const box of facultyBoxes) {
      if (!streamOrigins.has(box.streamIndex)) {
        streamOrigins.set(box.streamIndex, { x: box.x, y: box.y })
      }
    }
    return facultyBoxes.map((box) => {
      const column = (box.streamIndex - 1) % FACULTY_VIEW.cols
      const row = Math.floor((box.streamIndex - 1) / FACULTY_VIEW.cols)
      const cellX =
        FACULTY_VIEW.x + column * (STREAM_CELL.width + STREAM_CELL.gapX)
      const cellY =
        FACULTY_VIEW.y + row * (STREAM_CELL.height + FACULTY_ROW_GAP)
      const origin = streamOrigins.get(box.streamIndex)
      if (!origin) return box
      const dx = cellX - origin.x
      const dy = cellY - origin.y
      return {
        ...box,
        x: box.x + dx,
        y: box.y + dy,
        seats: box.seats.map((seat) => ({
          x: seat.x + dx,
          y: seat.y + dy,
        })),
        desks: box.desks.map((desk) => ({
          ...desk,
          x: desk.x + dx,
          y: desk.y + dy,
        })),
      }
    })
  }, [faculty, facultyBoxes])

  const displayById = useMemo(
    () => new Map(facultyDisplayBoxes.map((box) => [box.room.id, box])),
    [facultyDisplayBoxes],
  )

  const focusedBox = roomId
    ? displayById.get(roomId) ?? layout.byId.get(roomId) ?? null
    : null

  const focusScene = useMemo(
    () =>
      focusedBox
        ? buildFocusScene(
            focusedBox,
            placed.filter((item) => item.roomId === focusedBox.room.id).length,
          )
        : null,
    [focusedBox, placed],
  )

  const levelBounds = useMemo<Bounds>(() => {
    if (level === 'campus') {
      return { x: 0, y: 0, width: OVERVIEW.width, height: OVERVIEW.height }
    }
    if (level === 'faculty') {
      return { x: 0, y: 0, width: FACULTY_VIEW.width, height: FACULTY_VIEW.height }
    }
    if (level === 'masters') {
      return { x: 0, y: 0, width: MASTERS_VIEW.width, height: MASTERS_VIEW.height }
    }
    if (level === 'direction') {
      return {
        x: 0,
        y: 0,
        width: DIRECTION_VIEW.width,
        height: DIRECTION_VIEW.height,
      }
    }
    if (level === 'room' && focusScene) {
      return {
        x: 0,
        y: 0,
        width: focusScene.width,
        height: focusScene.height,
      }
    }
    return { x: 0, y: 0, width: OVERVIEW.width, height: OVERVIEW.height }
  }, [focusScene, level])

  useEffect(() => {
    if (stageSize.width === 0) return
    setViewBox(fitBounds(levelBounds, aspect))
  }, [aspect, levelBounds, stageSize.width])

  useEffect(() => {
    if (
      faculty &&
      faculty !== 'masters' &&
      !layout.faculties.includes(faculty)
    ) {
      setFaculty(null)
      setLevel('campus')
      setRoomId(null)
    }
    if (roomId && !layout.byId.has(roomId)) {
      setRoomId(null)
      setLevel(
        faculty === 'masters'
          ? directionFilter
            ? 'direction'
            : 'masters'
          : faculty
            ? 'faculty'
            : 'campus',
      )
    }
  }, [directionFilter, faculty, layout, roomId])

  useEffect(() => {
    onZoomChange(
      level === 'campus'
        ? 100
        : Math.round((levelBounds.width / viewBox.width) * 100),
    )
  }, [level, levelBounds.width, onZoomChange, viewBox.width])

  useEffect(() => {
    onFocusChange?.(level === 'room' ? roomId : null)
  }, [level, onFocusChange, roomId])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handler = (event: WheelEvent) => {
      event.preventDefault()
      if (level === 'campus') return
      const rect = svg.getBoundingClientRect()
      const mouseX =
        viewBox.x + ((event.clientX - rect.left) / rect.width) * viewBox.width
      const mouseY =
        viewBox.y + ((event.clientY - rect.top) / rect.height) * viewBox.height
      const factor = event.deltaY > 0 ? 1.12 : 0.89
      zoomTo(viewBox.width * factor, mouseX, mouseY)
    }
    svg.addEventListener('wheel', handler, { passive: false })
    return () => svg.removeEventListener('wheel', handler)
  }, [aspect, level, levelBounds, viewBox])

  function constrain(view: ViewBox): ViewBox {
    const pad = level === 'campus' ? 0 : 40
    const minX = levelBounds.x - pad
    const minY = levelBounds.y - pad
    const maxX = levelBounds.x + levelBounds.width + pad
    const maxY = levelBounds.y + levelBounds.height + pad
    let x = view.x
    let y = view.y
    if (view.width >= maxX - minX) {
      x = (minX + maxX) / 2 - view.width / 2
    } else {
      x = clamp(x, minX, maxX - view.width)
    }
    if (view.height >= maxY - minY) {
      y = (minY + maxY) / 2 - view.height / 2
    } else {
      y = clamp(y, minY, maxY - view.height)
    }
    return { x, y, width: view.width, height: view.height }
  }

  function zoomTo(nextWidth: number, anchorX: number, anchorY: number) {
    if (level === 'campus') return
    setViewBox((current) => {
      const maxWidth = Math.max(levelBounds.width * 1.4, layout.width * 1.2)
      const width = clamp(nextWidth, levelBounds.width * 0.12, maxWidth)
      const height = width / aspect
      const scale = width / current.width
      return constrain({
        x: anchorX - (anchorX - current.x) * scale,
        y: anchorY - (anchorY - current.y) * scale,
        width,
        height,
      })
    })
  }

  function zoomBy(factor: number) {
    zoomTo(
      viewBox.width * factor,
      viewBox.x + viewBox.width / 2,
      viewBox.y + viewBox.height / 2,
    )
  }

  function resetView() {
    setViewBox(fitBounds(levelBounds, aspect))
  }

  function goCampus() {
    setLevel('campus')
    setFaculty(null)
    setDirectionFilter(null)
    setRoomId(null)
    setHover(null)
  }

  function goFaculty() {
    if (!faculty) {
      goCampus()
      return
    }
    setLevel(faculty === 'masters' ? 'masters' : 'faculty')
    setDirectionFilter(null)
    setRoomId(null)
    setHover(null)
  }

  function goDirection() {
    if (!directionFilter) {
      goFaculty()
      return
    }
    setFaculty('masters')
    setLevel('direction')
    setRoomId(null)
    setHover(null)
  }

  function openFaculty(next: string) {
    setFaculty(next)
    setDirectionFilter(null)
    setLevel(next === 'masters' ? 'masters' : 'faculty')
    setRoomId(null)
    setHover(null)
    if (next === 'masters' && cohortFilter.startsWith('b')) {
      setCohortFilter('all')
    }
  }

  function openDirection(code: string, cohort?: string) {
    setFaculty('masters')
    setDirectionFilter(code)
    setLevel('direction')
    setRoomId(null)
    setHover(null)
    setCohortFilter(cohort ?? 'all')
  }

  function openRoom(box: RoomBox) {
    setFaculty(box.faculty || null)
    setDirectionFilter(null)
    setRoomId(box.room.id)
    setLevel('room')
    setHover(null)
  }

  // A room opened from a master direction keeps the direction scope so the
  // breadcrumb returns to the direction instead of a bachelor faculty.
  function openDirectionRoom(box: RoomBox) {
    setFaculty('masters')
    setRoomId(box.room.id)
    setLevel('room')
    setHover(null)
  }

  const filteredPlaced = useMemo(
    () =>
      placed.filter((item) => {
        if (faculty === 'masters') {
          if (item.agent.degree !== 'Master') return false
          if (directionFilter && item.agent.direction !== directionFilter) {
            return false
          }
        } else if (faculty && item.agent.faculty !== faculty) {
          return false
        }
        if (cohortFilter !== 'all' && cohortKey(item.agent) !== cohortFilter) {
          return false
        }
        return true
      }),
    [cohortFilter, directionFilter, faculty, placed],
  )

  const occupancy = useMemo(() => {
    const map = new Map<string, PlacedAgent[]>()
    for (const item of filteredPlaced) {
      const list = map.get(item.roomId)
      if (list) {
        list.push(item)
      } else {
        map.set(item.roomId, [item])
      }
    }
    return map
  }, [filteredPlaced])

  const visibleFacultyBoxes = useMemo(
    () =>
      facultyDisplayBoxes.filter((box) => {
        if (kindFilter === 'Lecture' && box.room.kind !== 'Lecture') return false
        if (kindFilter === 'Seminar' && box.room.kind !== 'Seminar') return false
        return true
      }),
    [facultyDisplayBoxes, kindFilter],
  )

  const scopeStats = useMemo(() => {
    const byFaculty = new Map<string, ViewerAgent[]>()
    const masters: ViewerAgent[] = []
    for (const item of placed) {
      const agent = item.agent
      if (agent.degree === 'Master') {
        masters.push(agent)
      } else {
        const list = byFaculty.get(agent.faculty) ?? []
        list.push(agent)
        byFaculty.set(agent.faculty, list)
      }
    }

    const facultyScopes = layout.faculties.map((name) => {
      const agents = byFaculty.get(name) ?? []
      const cohorts = new Map<string, number>()
      for (const cohort of COHORTS) {
        if (cohort.degree === 'Bachelor') cohorts.set(cohort.key, 0)
      }
      for (const agent of agents) {
        const key = cohortKey(agent)
        cohorts.set(key, (cohorts.get(key) ?? 0) + 1)
      }
      const boxes = academicBoxes.filter((box) => box.faculty === name)
      const capacity = boxes.reduce((sum, box) => sum + box.room.capacity, 0)
      return {
        key: name,
        name,
        kind: 'faculty' as const,
        agents: agents.length,
        capacity,
        rooms: boxes.length,
        cohorts,
        directions: new Map<string, number>(),
      }
    })

    const masterCohorts = new Map<string, number>()
    for (const cohort of COHORTS) {
      if (cohort.degree === 'Master') masterCohorts.set(cohort.key, 0)
    }
    const directions = new Map<string, number>()
    for (const direction of MASTER_DIRECTIONS) directions.set(direction, 0)
    for (const agent of masters) {
      const cohort = cohortKey(agent)
      masterCohorts.set(cohort, (masterCohorts.get(cohort) ?? 0) + 1)
      const direction = agent.direction ?? '—'
      directions.set(direction, (directions.get(direction) ?? 0) + 1)
    }

    return [
      ...facultyScopes,
      {
        key: 'masters',
        name: 'Магистратура',
        kind: 'masters' as const,
        agents: masters.length,
        capacity: 0,
        rooms: 0,
        cohorts: masterCohorts,
        directions,
      },
    ]
  }, [academicBoxes, layout.faculties, placed])

  const masterDirectionStats = useMemo(() => {
    const rows = new Map<
      string,
      {
        code: string
        faculty: string
        cohorts: Map<string, number>
        total: number
      }
    >()
    for (const code of MASTER_DIRECTIONS) {
      rows.set(code, {
        code,
        faculty: '',
        cohorts: new Map(
          COHORTS.filter((c) => c.degree === 'Master').map(
            (c) => [c.key, 0] as const,
          ),
        ),
        total: 0,
      })
    }
    for (const item of filteredPlaced) {
      const agent = item.agent
      if (agent.degree !== 'Master') continue
      const code = agent.direction ?? '—'
      let row = rows.get(code)
      if (!row) {
        row = {
          code,
          faculty: '',
          cohorts: new Map(
            COHORTS.filter((c) => c.degree === 'Master').map(
              (c) => [c.key, 0] as const,
            ),
          ),
          total: 0,
        }
        rows.set(code, row)
      }
      if (!row.faculty && agent.faculty) row.faculty = agent.faculty
      row.total += 1
      const key = cohortKey(agent)
      row.cohorts.set(key, (row.cohorts.get(key) ?? 0) + 1)
    }
    return [...rows.values()]
  }, [filteredPlaced])

  const directionTotals = useMemo(() => {
    if (!directionFilter) return null
    const cohorts = new Map<string, number>(
      COHORTS.filter((cohort) => cohort.degree === 'Master').map(
        (cohort) => [cohort.key, 0] as const,
      ),
    )
    let total = 0
    let parentFaculty = ''
    for (const item of placed) {
      const agent = item.agent
      if (agent.degree !== 'Master' || agent.direction !== directionFilter) {
        continue
      }
      total += 1
      const key = cohortKey(agent)
      cohorts.set(key, (cohorts.get(key) ?? 0) + 1)
      if (!parentFaculty && agent.faculty) parentFaculty = agent.faculty
    }
    return { total, cohorts, parentFaculty }
  }, [directionFilter, placed])

  const directionRooms = useMemo(() => {
    if (!directionFilter) return []
    const own = new Map<string, PlacedAgent[]>()
    for (const item of filteredPlaced) {
      const list = own.get(item.roomId)
      if (list) {
        list.push(item)
      } else {
        own.set(item.roomId, [item])
      }
    }
    const rows = []
    for (const [roomId, agents] of own) {
      const box = layout.byId.get(roomId)
      if (!box) continue
      const others = new Map<string, number>()
      for (const item of placed) {
        if (item.roomId !== roomId) continue
        const agent = item.agent
        if (agent.degree === 'Master' && agent.direction === directionFilter) {
          continue
        }
        others.set(agent.group, (others.get(agent.group) ?? 0) + 1)
      }
      rows.push({
        box,
        agents,
        others: [...others.entries()].sort((left, right) => right[1] - left[1]),
      })
    }
    return rows.sort(
      (left, right) =>
        right.agents.length - left.agents.length ||
        (left.box.number ?? Number.MAX_SAFE_INTEGER) -
          (right.box.number ?? Number.MAX_SAFE_INTEGER) ||
        left.box.room.id.localeCompare(right.box.room.id),
    )
  }, [directionFilter, filteredPlaced, layout.byId, placed])

  const focusAgents = focusedBox
    ? placed.filter((item) => item.roomId === focusedBox.room.id)
    : []
  const focusPlaced = useMemo(
    () => (focusScene ? placeFocusAgents(focusScene, focusAgents) : []),
    [focusAgents, focusScene],
  )

  const exactContacts = traceContacts !== null
  const interactionLines = useMemo(() => {
    if (!showRelations || !focusedBox) return []
    if (traceContacts !== null) {
      return traceInteractionLines(focusPlaced, traceContacts)
    }
    return buildInteractions(
      focusPlaced,
      graphEdges,
      `${focusKey}:${focusedBox.room.id}`,
    )
  }, [
    focusKey,
    focusPlaced,
    focusedBox,
    graphEdges,
    showRelations,
    traceContacts,
  ])

  const relationLines = useMemo(() => {
    const selectedId = selected?.stable_id
    const background: InteractionLine[] = []
    const selectedLines: InteractionLine[] = []
    for (const line of interactionLines) {
      if (
        selectedId !== undefined &&
        (line.from === selectedId || line.to === selectedId)
      ) {
        selectedLines.push({ ...line, width: 2.4, opacity: 1 })
      } else {
        background.push(line)
      }
    }
    return { background, selected: selectedLines }
  }, [interactionLines, selected?.stable_id])

  const interactingIds = useMemo(
    () => new Set(interactionLines.flatMap((line) => [line.from, line.to])),
    [interactionLines],
  )

  const hoverAgent = (event: React.MouseEvent, agent: ViewerAgent) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return
    setHover({
      x: event.clientX - rect.left + 14,
      y: event.clientY - rect.top + 14,
      agent,
    })
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || level === 'campus') return
    movedRef.current = false
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: viewBox.x,
      originY: viewBox.y,
      moved: false,
    }
  }

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= 3) return
      drag.moved = true
      movedRef.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const scaleX = viewBox.width / rect.width
    const scaleY = viewBox.height / rect.height
    setViewBox((current) =>
      constrain({
        ...current,
        x: drag.originX - dx * scaleX,
        y: drag.originY - dy * scaleY,
      }),
    )
  }

  const onPointerUp = (event?: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) movedRef.current = dragRef.current.moved
    dragRef.current = null
    if (event && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const occupancyOf = (box: RoomBox) => occupancy.get(box.room.id)?.length ?? 0
  const corridorCount = layout.corridorBox
    ? placed.filter((item) => item.roomId === layout.corridorBox!.room.id).length
    : 0
  const gymCount = layout.gymBox
    ? placed.filter((item) => item.roomId === layout.gymBox!.room.id).length
    : 0

  const campusLayer = useMemo(() => {
    return (
      <g>
        <text x={OVERVIEW.x + 4} y={34} className="map-overview-title">
          КАМПУС · 5 ФАКУЛЬТЕТОВ + МАГИСТРАТУРА
        </text>
        <text x={OVERVIEW.x + 4} y={56} className="map-overview-subtitle">
          {placed.length > 0
            ? `${placed.length} агентов на местах · выберите факультет или магистратуру`
            : 'все агенты вне кампуса · выберите такт учебного дня'}
        </text>
        {scopeStats.map((stat, index) => {
          const x =
            OVERVIEW_CARD.x + index * (OVERVIEW_CARD.width + OVERVIEW_CARD.gap)
          const y = OVERVIEW_CARD.y
          const masters = stat.kind === 'masters'
          const cohorts = COHORTS.filter((cohort) =>
            masters ? cohort.degree === 'Master' : cohort.degree === 'Bachelor',
          )
          const maxCohort = Math.max(
            1,
            ...cohorts.map((cohort) => stat.cohorts.get(cohort.key) ?? 0),
          )
          const active = stat.agents > 0
          return (
            <g
              key={stat.key}
              className={`map-faculty-card ${masters ? 'masters' : ''}`}
              onClick={() => openFaculty(stat.key)}
            >
              <rect
                x={x}
                y={y}
                width={OVERVIEW_CARD.width}
                height={OVERVIEW_CARD.height}
                rx={12}
                fill={masters ? '#faf8ff' : active ? '#f7fbff' : '#fafafa'}
                stroke={masters ? '#9b86c9' : active ? '#7fb3d5' : '#cfd8dc'}
                strokeWidth={masters || active ? 2 : 1.2}
              />
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + 42}
                textAnchor="middle"
                className={masters ? 'map-masters-title' : 'map-faculty-name'}
              >
                {stat.name}
              </text>
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + 68}
                textAnchor="middle"
                className="map-faculty-count"
              >
                {masters
                  ? mastersLabel(stat.agents)
                  : `${stat.agents} / ${stat.capacity}`}
              </text>
              {cohorts.map((cohort, cohortIndex) => {
                const count = stat.cohorts.get(cohort.key) ?? 0
                const ratio = Math.min(1, count / maxCohort)
                const barY = y + 96 + cohortIndex * 62
                return (
                  <g key={cohort.key}>
                    <text x={x + 14} y={barY + 11} className="map-faculty-year">
                      {cohort.shortLabel}
                    </text>
                    <rect
                      x={x + 64}
                      y={barY}
                      width={78}
                      height={12}
                      rx={6}
                      fill="#e8eef3"
                    />
                    <rect
                      x={x + 64}
                      y={barY}
                      width={78 * ratio}
                      height={12}
                      rx={6}
                      fill={
                        masters
                          ? ratio > 0.75
                            ? '#6f4fa3'
                            : '#a58ac9'
                          : ratio > 0.75
                            ? '#2e86c1'
                            : '#7fb3d5'
                      }
                    />
                    <text
                      x={x + OVERVIEW_CARD.width - 14}
                      y={barY + 11}
                      textAnchor="end"
                      className="map-faculty-value"
                    >
                      {count}
                    </text>
                  </g>
                )
              })}
              {masters && (
                <g>
                  <text
                    x={x + 14}
                    y={y + 226}
                    className="map-masters-caption"
                  >
                    НАПРАВЛЕНИЯ
                  </text>
                  {stat.agents > 0 ? (
                    [...stat.directions.entries()]
                      .filter(([, count]) => count > 0)
                      .sort(([left], [right]) => left.localeCompare(right))
                      .map(([direction, count], directionIndex) => {
                        const column = directionIndex % 2
                        const row = Math.floor(directionIndex / 2)
                        return (
                          <text
                            key={direction}
                            x={x + 14 + column * 82}
                            y={y + 250 + row * 30}
                            className="map-masters-direction"
                          >
                            {direction} · {count}
                          </text>
                        )
                      })
                  ) : (
                    <text
                      x={x + 14}
                      y={y + 250}
                      className="map-masters-direction"
                    >
                      магистрантов нет
                    </text>
                  )}
                </g>
              )}
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + OVERVIEW_CARD.height - 42}
                textAnchor="middle"
                className="map-faculty-open"
              >
                {masters ? 'Открыть магистратуру →' : 'Открыть факультет →'}
              </text>
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + OVERVIEW_CARD.height - 20}
                textAnchor="middle"
                className="map-faculty-hint"
              >
                {masters
                  ? stat.agents > 0
                    ? '6 направлений · 2 курса'
                    : 'магистратура не набрана'
                  : `${roomsLabel(stat.rooms)} · 4 курса`}
              </text>
            </g>
          )
        })}
      </g>
    )
  }, [openFaculty, placed.length, scopeStats])

  const facultyLayer = useMemo(() => {
    const streamYears = layout.streams.map((stream) => stream.enrollmentYear)
    const newestYear = streamYears.length ? Math.max(...streamYears) : null
    const oldestYear = streamYears.length ? Math.min(...streamYears) : null
    return (
      <g>
        {faculty && (
          <>
            <text x={FACULTY_VIEW.x} y={30} className="map-faculty-heading">
              ФАКУЛЬТЕТ {faculty} · 4 КУРСА
            </text>
            <text x={FACULTY_VIEW.x} y={54} className="map-overview-subtitle">
              4 курса бакалавриата · {layout.streams.length} наборов аудиторий
              {newestYear !== null && oldestYear !== null
                ? ` (${newestYear}–${oldestYear})`
                : ''}{' '}
              · магистранты учатся во всех
            </text>
          </>
        )}
        {layout.streams.map((stream) => {
          const column = (stream.index - 1) % FACULTY_VIEW.cols
          const row = Math.floor((stream.index - 1) / FACULTY_VIEW.cols)
          const cellX =
            FACULTY_VIEW.x + column * (STREAM_CELL.width + STREAM_CELL.gapX)
          const cellY =
            FACULTY_VIEW.y + row * (STREAM_CELL.height + FACULTY_ROW_GAP)
          return (
            <text
              key={`stream-${stream.suffix}`}
              x={cellX + 2}
              y={cellY - 9}
              className="map-year-label"
            >
              набор {stream.enrollmentYear}
            </text>
          )
        })}
        {visibleFacultyBoxes.map((box) => {
          const colors = ROOM_COLORS[box.room.kind] ?? ROOM_COLORS.Seminar
          const count = occupancyOf(box)
          const ratio = Math.min(1, count / Math.max(1, box.room.capacity))
          const active = count > 0
          const dimmed = cohortFilter !== 'all' && !active
          const x = box.x
          const y = box.y
          return (
            <g
              key={box.room.id}
              className="map-room"
              opacity={dimmed ? 0.38 : 1}
              onClick={(event) => {
                event.stopPropagation()
                if (movedRef.current) {
                  movedRef.current = false
                  return
                }
                openRoom(box)
              }}
            >
              <rect
                x={x}
                y={y}
                width={box.width}
                height={box.height}
                rx={7}
                fill={colors.fill}
                stroke={active ? colors.stroke : '#c7d0d8'}
                strokeWidth={active ? 2.2 : 1}
              />
              {active && (
                <rect
                  x={x}
                  y={y + box.height - 6}
                  width={box.width * ratio}
                  height={6}
                  rx={3}
                  fill={colors.stroke}
                />
              )}
              <text
                x={x + box.width / 2}
                y={y + 26}
                textAnchor="middle"
                className="map-room-name"
              >
                {box.shortLabel}
              </text>
              <text
                x={x + box.width / 2}
                y={y + 50}
                textAnchor="middle"
                className="map-room-capacity"
              >
                {count} / {box.room.capacity}
              </text>
              {box.room.kind === 'Lecture' && (
                <text
                  x={x + box.width / 2}
                  y={y + 78}
                  textAnchor="middle"
                  className="map-room-open"
                >
                  открыть →
                </text>
              )}
            </g>
          )
        })}
      </g>
    )
  }, [cohortFilter, faculty, layout.streams, occupancy, visibleFacultyBoxes])

  const mastersLayer = useMemo(() => {
    const maxTotal = Math.max(
      1,
      ...masterDirectionStats.map((row) => row.total),
    )
    const masterCohorts = COHORTS.filter((cohort) => cohort.degree === 'Master')
    const activeCohort = COHORTS.find((cohort) => cohort.key === cohortFilter)
    return (
      <g>
        <text x={MASTERS_VIEW.x} y={30} className="map-faculty-heading">
          МАГИСТРАТУРА · 6 НАПРАВЛЕНИЙ
        </text>
        <text x={MASTERS_VIEW.x} y={54} className="map-overview-subtitle">
          {mastersLabel(filteredPlaced.length)} на местах ·{' '}
          {activeCohort ? activeCohort.label : '2 курса'} · магистранты
          занимаются в аудиториях всех факультетов
        </text>
        {masterDirectionStats.map((row, index) => {
          const column = index % MASTERS_VIEW.cols
          const rowIndex = Math.floor(index / MASTERS_VIEW.cols)
          const x =
            MASTERS_VIEW.x +
            column * (MASTER_CARD.width + MASTER_CARD.gapX)
          const y =
            MASTERS_VIEW.y +
            rowIndex * (MASTER_CARD.height + MASTER_CARD.gapY)
          const ratio = Math.min(1, row.total / maxTotal)
          return (
            <g
              key={row.code}
              className="map-master-card"
              onClick={() => openDirection(row.code)}
            >
              <rect
                x={x}
                y={y}
                width={MASTER_CARD.width}
                height={MASTER_CARD.height}
                rx={10}
                fill="#fbf9ff"
                stroke="#cbbde4"
                strokeWidth={1.5}
              />
              <text
                x={x + 20}
                y={y + 42}
                className="map-master-direction"
              >
                {row.code}
              </text>
              {row.faculty && (
                <text
                  x={x + MASTER_CARD.width - 20}
                  y={y + 30}
                  textAnchor="end"
                  className="map-master-faculty"
                >
                  {row.code === 'ГП'
                    ? 'случайное направление'
                    : `из бакалавриата ${row.faculty}`}
                </text>
              )}
              <text
                x={x + MASTER_CARD.width - 20}
                y={y + 56}
                textAnchor="end"
                className="map-master-total"
              >
                {row.total}
              </text>
              <rect
                x={x + 20}
                y={y + 72}
                width={MASTER_CARD.width - 40}
                height={8}
                rx={4}
                fill="#ece5f6"
              />
              <rect
                x={x + 20}
                y={y + 72}
                width={(MASTER_CARD.width - 40) * ratio}
                height={8}
                rx={4}
                fill="#8d6bb8"
              />
              {masterCohorts.map((cohort, cohortIndex) => {
                const count = row.cohorts.get(cohort.key) ?? 0
                const barY = y + 102 + cohortIndex * 38
                return (
                  <g
                    key={cohort.key}
                    className="map-master-cohort"
                    onClick={(event) => {
                      event.stopPropagation()
                      openDirection(row.code, cohort.key)
                    }}
                  >
                    <text
                      x={x + 20}
                      y={barY + 12}
                      className="map-master-cohort-label"
                    >
                      {cohort.shortLabel}
                    </text>
                    <rect
                      x={x + 92}
                      y={barY + 2}
                      width={170}
                      height={10}
                      rx={5}
                      fill="#efeaf7"
                    />
                    <rect
                      x={x + 92}
                      y={barY + 2}
                      width={170 * Math.min(1, count / Math.max(1, row.total))}
                      height={10}
                      rx={5}
                      fill={cohort.key === 'm1' ? '#8d6bb8' : '#b9a4d6'}
                    />
                    <text
                      x={x + MASTER_CARD.width - 20}
                      y={barY + 12}
                      textAnchor="end"
                      className="map-master-value"
                    >
                      {count}
                    </text>
                  </g>
                )
              })}
              {row.faculty && (
                <text
                  x={x + 20}
                  y={y + MASTER_CARD.height - 14}
                  className="map-master-open"
                >
                  открыть направление →
                </text>
              )}
            </g>
          )
        })}
      </g>
    )
  }, [cohortFilter, filteredPlaced.length, masterDirectionStats])

  const directionLayer = useMemo(() => {
    if (!directionFilter) return null
    const totals = directionTotals ?? {
      total: 0,
      cohorts: new Map<string, number>(),
      parentFaculty: '',
    }
    const masterCohorts = COHORTS.filter((cohort) => cohort.degree === 'Master')
    const activeCohort = COHORTS.find(
      (cohort) => cohort.key === cohortFilter && cohort.degree === 'Master',
    )
    const totalInRooms = directionRooms.reduce(
      (sum, room) => sum + room.agents.length,
      0,
    )
    const roomsPerPage = DIRECTION_ROOM_COLS * 5
    return (
      <g>
        <text x={DIRECTION_VIEW.x} y={30} className="map-faculty-heading">
          МАГИСТРАТУРА · {directionFilter}
        </text>
        <text x={DIRECTION_VIEW.x} y={54} className="map-overview-subtitle">
          {mastersLabel(totals.total)} ·{' '}
          {activeCohort ? activeCohort.label : '2 курса'} ·{' '}
          {directionFilter === 'ГП'
            ? 'случайное направление'
            : totals.parentFaculty && totals.parentFaculty !== '—'
              ? `из бакалавриата ${totals.parentFaculty}`
              : 'внешний набор'}
        </text>
        <text x={DIRECTION_VIEW.x} y={76} className="map-direction-note">
          В новых прогонах: М→ММ · П→ПМ · Р→РМ · Эк→ЭкМ · Ф→ПО · ГП —
          случайное направление. Занятия идут в аудиториях всех факультетов.
        </text>
        {masterCohorts.map((cohort, index) => {
          const count = totals.cohorts.get(cohort.key) ?? 0
          const x = DIRECTION_VIEW.x + index * 270
          return (
            <g key={cohort.key}>
              <rect
                x={x}
                y={96}
                width={250}
                height={54}
                rx={9}
                fill="#fbf9ff"
                stroke="#d7cce8"
              />
              <text x={x + 16} y={119} className="map-master-cohort-label">
                {cohort.label}
              </text>
              <text
                x={x + 234}
                y={127}
                textAnchor="end"
                className="map-master-total"
              >
                {count}
              </text>
            </g>
          )
        })}
        <text x={DIRECTION_VIEW.x} y={186} className="map-direction-section">
          СЕЙЧАС В АУДИТОРИЯХ · {slotLabel(slot).toLowerCase()}
        </text>
        <text x={DIRECTION_VIEW.x} y={206} className="map-direction-subtitle">
          {totalInRooms} на местах · {roomsLabel(directionRooms.length)}
          {activeCohort ? ` · фильтр: ${activeCohort.label}` : ''}
        </text>
        {directionRooms.length === 0 && (
          <text
            x={DIRECTION_VIEW.x}
            y={252}
            textAnchor="start"
            className="map-empty-text"
          >
            Сейчас у направления нет занятий в аудиториях — перемена, спортзал
            или выходной.
          </text>
        )}
        {directionRooms.slice(0, roomsPerPage).map((room, index) => {
          const column = index % DIRECTION_ROOM_COLS
          const rowIndex = Math.floor(index / DIRECTION_ROOM_COLS)
          const x =
            DIRECTION_VIEW.x +
            column * (DIRECTION_ROOM.width + DIRECTION_ROOM.gapX)
          const y =
            226 + rowIndex * (DIRECTION_ROOM.height + DIRECTION_ROOM.gapY)
          const others = room.others
            .slice(0, 3)
            .map(([group, count]) => `${group} (${count})`)
            .join(', ')
          return (
            <g
              key={room.box.room.id}
              className="map-direction-room"
              onClick={(event) => {
                event.stopPropagation()
                openDirectionRoom(room.box)
              }}
            >
              <rect
                x={x}
                y={y}
                width={DIRECTION_ROOM.width}
                height={DIRECTION_ROOM.height}
                rx={8}
                fill="#ffffff"
                stroke="#d7cce8"
              />
              <text
                x={x + 14}
                y={y + 20}
                className="map-direction-room-name"
              >
                {room.box.label}
              </text>
              <text
                x={x + DIRECTION_ROOM.width - 14}
                y={y + 20}
                textAnchor="end"
                className="map-direction-room-count"
              >
                {room.agents.length} / {room.box.room.capacity}
              </text>
              <text
                x={x + 14}
                y={y + 38}
                className="map-direction-room-mix"
              >
                {others
                  ? `вместе: ${others}${room.others.length > 3 ? '…' : ''}`
                  : 'только магистранты'}
              </text>
            </g>
          )
        })}
        {directionRooms.length > roomsPerPage && (
          <text
            x={DIRECTION_VIEW.x}
            y={
              226 +
              5 * (DIRECTION_ROOM.height + DIRECTION_ROOM.gapY) +
              18
            }
            className="map-direction-subtitle"
          >
            ещё {directionRooms.length - roomsPerPage} аудиторий
          </text>
        )}
      </g>
    )
  }, [
    cohortFilter,
    directionFilter,
    directionRooms,
    directionTotals,
    slot,
  ])

  const roomLayer = useMemo(() => {
    if (!focusScene) return null
    const colors = ROOM_COLORS[focusScene.kind] ?? ROOM_COLORS.Seminar
    const count = focusPlaced.length
    const occupiedSeats = new Set(focusPlaced.map((item) => item.seatIndex))
    const width = focusScene.width
    const height = focusScene.height

    const chairs = focusScene.dense
      ? null
      : focusScene.seats.map((seat, index) => (
          <circle
            key={`chair-${index}`}
            cx={seat.x}
            cy={seat.y}
            r={focusScene.radius + 3}
            fill={occupiedSeats.has(index) ? '#eceff1' : '#ffffff'}
            stroke="#cfd8dc"
            strokeWidth={1}
          />
        ))

    const desks = focusScene.desks.map((desk, index) => (
      <g key={`desk-${index}`}>
        <rect
          x={desk.x + 2}
          y={desk.y + 3}
          width={desk.width}
          height={desk.height}
          rx={3}
          fill="#263238"
          opacity={0.06}
        />
        <rect
          x={desk.x}
          y={desk.y}
          width={desk.width}
          height={desk.height}
          rx={3}
          fill="#f6e7c8"
          stroke="#d8bd92"
          strokeWidth={1.2}
        />
        <line
          x1={desk.x + 6}
          y1={desk.y + desk.height - 3}
          x2={desk.x + desk.width - 6}
          y2={desk.y + desk.height - 3}
          stroke="#e6d0a8"
          strokeWidth={1.4}
        />
      </g>
    ))

    const board = focusScene.board && (
      <g>
        <rect
          x={focusScene.board.x}
          y={focusScene.board.y}
          width={focusScene.board.width}
          height={focusScene.board.height}
          rx={4}
          fill="#31424a"
          stroke="#263238"
          strokeWidth={1.5}
        />
        <rect
          x={focusScene.board.x + 10}
          y={focusScene.board.y + focusScene.board.height - 4}
          width={focusScene.board.width - 20}
          height={2}
          rx={1}
          fill="#5d7079"
        />
      </g>
    )

    const lectern = focusScene.lectern && (
      <g>
        <rect
          x={focusScene.lectern.x}
          y={focusScene.lectern.y}
          width={focusScene.lectern.width}
          height={focusScene.lectern.height}
          rx={3}
          fill="#e8d5b5"
          stroke="#c9ac82"
          strokeWidth={1.2}
        />
        <text
          x={focusScene.lectern.x + focusScene.lectern.width / 2}
          y={focusScene.lectern.y + focusScene.lectern.height + 14}
          textAnchor="middle"
          className="map-focus-note"
        >
          преподаватель
        </text>
      </g>
    )

    const sections = focusScene.sections.map((section, index) => (
      <g key={`section-${index}`}>
        {index > 0 && (
          <line
            x1={(focusScene.sections[index - 1].x + section.x) / 2}
            y1={focusScene.contentTop - 26}
            x2={(focusScene.sections[index - 1].x + section.x) / 2}
            y2={height - 36}
            stroke="#e0e0e0"
            strokeWidth={1}
            strokeDasharray="5 6"
          />
        )}
        <text
          x={section.x}
          y={focusScene.contentTop - 14}
          textAnchor="middle"
          className="map-focus-note"
        >
          {section.label}
        </text>
      </g>
    ))

    return (
      <g>
        <rect
          x={24}
          y={18}
          width={width - 48}
          height={height - 36}
          rx={16}
          fill={colors.fill}
          stroke={colors.stroke}
          strokeWidth={1.5}
        />
        <text x={56} y={50} className="map-focus-overline">
          {focusScene.kindLabel}
        </text>
        <text x={56} y={81} className="map-focus-title">
          {focusScene.label}
        </text>
        <text x={56} y={103} className="map-focus-subtitle">
          {focusScene.subtitle} · {focusScene.capacity} мест
        </text>
        <text
          x={width - 56}
          y={70}
          textAnchor="end"
          className="map-focus-capacity"
        >
          {count} / {focusScene.capacity}
        </text>
        <text
          x={width - 56}
          y={92}
          textAnchor="end"
          className="map-focus-note"
        >
          занято сейчас
        </text>
        {board}
        {lectern}
        {sections}
        {chairs}
        {desks}
      </g>
    )
  }, [focusPlaced, focusScene])

  const agentLayer = useMemo(() => {
    return (
      <g>
        {focusPlaced.map((item) => {
          const agent = item.agent
          const isSelected = selected?.stable_id === agent.stable_id
          const hasRelation = interactingIds.has(agent.stable_id)
          return (
            <g key={agent.stable_id}>
              {isSelected && (
                <circle
                  cx={item.x}
                  cy={item.y}
                  r={item.radius + 4}
                  fill="none"
                  stroke="#f1c40f"
                  strokeWidth={2}
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={item.x}
                cy={item.y}
                r={item.radius}
                fill={emotionColor(agent.primary_emotion, agent.primary_value)}
                stroke={showRelations && hasRelation ? '#1b2631' : '#333333'}
                strokeWidth={showRelations && hasRelation ? 1.6 : 0.8}
                className="map-agent"
                data-stable-id={agent.stable_id}
                data-room={item.roomId}
                data-group={agent.group}
                onClick={(event) => {
                  event.stopPropagation()
                  if (movedRef.current) {
                    movedRef.current = false
                    return
                  }
                  onSelect(agent)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  onOpenInspector(agent)
                }}
                onMouseEnter={(event) => hoverAgent(event, agent)}
                onMouseMove={(event) => hoverAgent(event, agent)}
                onMouseLeave={() => setHover(null)}
              />
            </g>
          )
        })}
      </g>
    )
  }, [focusPlaced, interactingIds, onOpenInspector, onSelect, selected?.stable_id, showRelations])

  const contactCount =
    relationLines.background.length + relationLines.selected.length
  const contextLabel =
    level === 'campus'
      ? 'обзор факультетов'
      : level === 'masters'
        ? 'магистратура'
        : level === 'direction'
          ? `магистратура · ${directionFilter ?? ''}`
          : level === 'faculty'
            ? `факультет ${faculty ?? ''}`
            : focusedBox
              ? focusedBox.label
              : 'аудитория'

  return (
    <div className="uni-map-pane">
      <div className="uni-map-toolbar">
        <div className="uni-map-title">
          <strong>Карта кампуса</strong>
          <span>
            {contextLabel} · {slotLabel(slot).toLowerCase()} ·{' '}
            {level === 'room'
              ? `${focusPlaced.length} агентов · ${
                  showRelations
                    ? exactContacts || graphEdges !== null
                      ? contactsLabel(contactCount)
                      : 'связи загружаются'
                    : 'связи скрыты'
                }`
              : `${level === 'masters' || level === 'direction' ? filteredPlaced.length : placed.length} на местах`}
          </span>
        </div>
        <div className="uni-map-tools">
          {level === 'room' && (
            <button
              className={showRelations ? 'active' : ''}
              onClick={onToggleRelations}
              title="Показать или скрыть контакты текущего такта"
            >
              Связи
            </button>
          )}
          <button onClick={() => zoomBy(0.8)} disabled={level === 'campus'} title="Приблизить">
            +
          </button>
          <button onClick={() => zoomBy(1.25)} disabled={level === 'campus'} title="Отдалить">
            −
          </button>
          <button onClick={resetView} disabled={level === 'campus'} title="Вернуть масштаб">
            Сброс
          </button>
          {level !== 'room' && layout.corridorBox && (
            <button
              onClick={() =>
                level === 'direction'
                  ? openDirectionRoom(layout.corridorBox!)
                  : openRoom(layout.corridorBox!)
              }
              title="Открыть коридор"
            >
              Холл · {corridorCount}
            </button>
          )}
          {level !== 'room' && layout.gymBox && (
            <button
              onClick={() =>
                level === 'direction'
                  ? openDirectionRoom(layout.gymBox!)
                  : openRoom(layout.gymBox!)
              }
              title="Открыть спортзал"
            >
              Спортзал · {gymCount}
            </button>
          )}
          <button onClick={goCampus} disabled={level === 'campus'}>
            Обзор
          </button>
        </div>
      </div>

      <div className="uni-map-filters">
        <nav className="uni-map-crumbs">
          <button className={level === 'campus' ? 'active' : ''} onClick={goCampus}>
            Кампус
          </button>
          {faculty && (
            <>
              <span>/</span>
              <button
                className={
                  level === 'faculty' || level === 'masters' ? 'active' : ''
                }
                onClick={goFaculty}
              >
                {faculty === 'masters' ? 'Магистратура' : faculty}
              </button>
            </>
          )}
          {directionFilter && (
            <>
              <span>/</span>
              <button
                className={level === 'direction' ? 'active' : ''}
                onClick={goDirection}
              >
                {directionFilter}
              </button>
            </>
          )}
          {level === 'room' && focusedBox && (
            <>
              <span>/</span>
              <button className="active">{focusedBox.shortLabel.toLowerCase()}</button>
            </>
          )}
        </nav>
        <div className="uni-map-filter-controls">
          <label>
            Раздел
            <select
              value={faculty ?? 'all'}
              onChange={(event) => {
                const value = event.target.value
                if (value === 'all') {
                  goCampus()
                } else {
                  openFaculty(value)
                }
              }}
            >
              <option value="all">все</option>
              <optgroup label="Факультеты">
                {layout.faculties.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Магистратура">
                <option value="masters">Магистратура</option>
              </optgroup>
            </select>
          </label>
          <label>
            Когорта
            <select
              value={cohortFilter}
              disabled={level === 'campus'}
              onChange={(event) => setCohortFilter(event.target.value)}
            >
              <option value="all">все</option>
              {level === 'masters' || level === 'direction' ? (
                <optgroup label="Магистратура">
                  {COHORTS.filter(
                    (cohort) => cohort.degree === 'Master',
                  ).map((cohort) => (
                    <option key={cohort.key} value={cohort.key}>
                      {cohort.label}
                    </option>
                  ))}
                </optgroup>
              ) : (
                <>
                  <optgroup label="Бакалавриат">
                    {COHORTS.filter(
                      (cohort) => cohort.degree === 'Bachelor',
                    ).map((cohort) => (
                      <option key={cohort.key} value={cohort.key}>
                        {cohort.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Магистратура">
                    {COHORTS.filter(
                      (cohort) => cohort.degree === 'Master',
                    ).map((cohort) => (
                      <option key={cohort.key} value={cohort.key}>
                        {cohort.label}
                      </option>
                    ))}
                  </optgroup>
                </>
              )}
            </select>
          </label>
          <label>
            Зоны
            <select
              value={kindFilter}
              disabled={level !== 'faculty'}
              onChange={(event) =>
                setKindFilter(event.target.value as KindFilter)
              }
            >
              <option value="all">все</option>
              <option value="Lecture">лекции</option>
              <option value="Seminar">семинары</option>
            </select>
          </label>
        </div>
      </div>

      <div className="uni-map-stage" ref={stageRef}>
        <svg
          ref={svgRef}
          className="uni-map-svg"
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            onPointerUp()
            setHover(null)
          }}
          onClick={() => {
            if (movedRef.current) {
              movedRef.current = false
              return
            }
            onSelect(null)
          }}
        >
          <rect
            x={viewBox.x}
            y={viewBox.y}
            width={viewBox.width}
            height={viewBox.height}
            fill="#ffffff"
          />
          {level === 'campus' && campusLayer}
          {level === 'faculty' && faculty !== 'masters' && facultyLayer}
          {level === 'masters' && mastersLayer}
          {level === 'direction' && directionLayer}
          {level === 'room' && (
            <>
              {roomLayer}
              {relationLines.background.map((line) => (
                <line
                  key={`relation-${line.key}`}
                  className="map-relation"
                  data-from={line.from}
                  data-to={line.to}
                  data-outcome={line.outcome}
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke={line.color}
                  strokeWidth={line.width}
                  strokeDasharray="4 3"
                  opacity={line.opacity}
                />
              ))}
              {relationLines.selected.map((line) => (
                <line
                  key={`selected-relation-${line.key}`}
                  className="map-relation selected"
                  data-from={line.from}
                  data-to={line.to}
                  data-outcome={line.outcome}
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke={line.color}
                  strokeWidth={line.width}
                  strokeDasharray="5 3"
                  opacity={line.opacity}
                />
              ))}
              {agentLayer}
              {focusPlaced.length === 0 && (
                <text
                  x={focusScene ? focusScene.width / 2 : 0}
                  y={
                    focusScene
                      ? focusScene.dense
                        ? focusScene.height / 2
                        : focusScene.height - 28
                      : 0
                  }
                  textAnchor="middle"
                  className="map-empty-text"
                >
                  В этой аудитории сейчас никого нет
                </text>
              )}
            </>
          )}
        </svg>

        {hover && level === 'room' && (
          <div className="uni-tooltip" style={{ left: hover.x, top: hover.y }}>
            <strong>{hover.agent.name}</strong>
            <span>{hover.agent.string_id}</span>
            <span>
              Группа: {hover.agent.group} · {hover.agent.archetype_localized}
            </span>
            <span>
              Спорт: {Math.round(hover.agent.sportiness * 100)}% · прогулы:{' '}
              {Math.round(Math.round(hover.agent.skip_tendency * 100))}%
            </span>
            <span>
              Эмоция: {hover.agent.primary_localized} (
              {hover.agent.primary_value > 0 ? '+' : ''}
              {hover.agent.primary_value})
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
