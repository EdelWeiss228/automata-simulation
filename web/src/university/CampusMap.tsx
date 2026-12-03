import { useEffect, useMemo, useRef, useState } from 'react'
import { emotionColor } from './emotions'
import { buildFocusScene, placeFocusAgents } from './focus'
import { buildInteractions, type InteractionLine } from './interactions'
import type { CampusLayout, PlacedAgent, RoomBox, Slot } from './layout'
import { roomLabel, slotLabel } from './layout'
import type { RelationEdge, ViewerAgent } from './types'

interface CampusMapProps {
  layout: CampusLayout
  placed: PlacedAgent[]
  selected: ViewerAgent | null
  graphEdges: RelationEdge[] | null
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

type Level = 'campus' | 'faculty' | 'room'
type YearFilter = 'all' | number
type KindFilter = 'all' | 'Lecture' | 'Seminar'

const ROOM_COLORS: Record<string, { fill: string; stroke: string }> = {
  Lecture: { fill: '#e3f2fd', stroke: '#2196f3' },
  Seminar: { fill: '#e8f5e9', stroke: '#4caf50' },
  Corridor: { fill: '#f5f5f5', stroke: '#cfd8dc' },
  Gym: { fill: '#fff3e0', stroke: '#ff9800' },
}

const OVERVIEW = { x: 24, y: 24, width: 1200, height: 700 }
const OVERVIEW_CARD = { width: 212, height: 566, gap: 18, x: 24, y: 78 }
const YEAR_CELL = { width: 340, height: 268, gapX: 18 }
const FACULTY_ROW_GAP = 36
const FACULTY_VIEW = {
  x: 42,
  y: 72,
  cols: 3,
  width: 42 + 3 * YEAR_CELL.width + 2 * YEAR_CELL.gapX + 24,
  height: 72 + 2 * YEAR_CELL.height + FACULTY_ROW_GAP + 24,
}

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
  const [roomId, setRoomId] = useState<string | null>(null)
  const [yearFilter, setYearFilter] = useState<YearFilter>('all')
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
    const yearOrigins = new Map<number, { x: number; y: number }>()
    for (const box of facultyBoxes) {
      if (!yearOrigins.has(box.yearIndex)) {
        yearOrigins.set(box.yearIndex, { x: box.x, y: box.y })
      }
    }
    return facultyBoxes.map((box) => {
      const column = (box.yearIndex - 1) % FACULTY_VIEW.cols
      const row = Math.floor((box.yearIndex - 1) / FACULTY_VIEW.cols)
      const cellX =
        FACULTY_VIEW.x + column * (YEAR_CELL.width + YEAR_CELL.gapX)
      const cellY =
        FACULTY_VIEW.y + row * (YEAR_CELL.height + FACULTY_ROW_GAP)
      const origin = yearOrigins.get(box.yearIndex)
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
    if (faculty && !layout.faculties.includes(faculty)) {
      setFaculty(null)
      setLevel('campus')
      setRoomId(null)
    }
    if (roomId && !layout.byId.has(roomId)) {
      setRoomId(null)
      setLevel(faculty ? 'faculty' : 'campus')
    }
  }, [faculty, layout, roomId])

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
    setRoomId(null)
    setHover(null)
  }

  function openFaculty(next: string) {
    setFaculty(next)
    setLevel('faculty')
    setRoomId(null)
    setHover(null)
  }

  function openRoom(box: RoomBox) {
    setFaculty(box.faculty || null)
    setRoomId(box.room.id)
    setLevel('room')
    setHover(null)
  }

  const filteredPlaced = useMemo(
    () =>
      placed.filter((item) => {
        if (faculty && item.agent.faculty !== faculty) return false
        if (yearFilter !== 'all' && item.agent.course_year !== yearFilter) {
          return false
        }
        return true
      }),
    [faculty, placed, yearFilter],
  )

  const occupancy = useMemo(() => {
    const map = new Map<string, ViewerAgent[]>()
    for (const item of filteredPlaced) {
      const list = map.get(item.roomId)
      if (list) {
        list.push(item.agent)
      } else {
        map.set(item.roomId, [item.agent])
      }
    }
    return map
  }, [filteredPlaced])

  const visibleFacultyBoxes = useMemo(
    () =>
      facultyDisplayBoxes.filter((box) => {
        if (yearFilter !== 'all' && box.yearIndex !== yearFilter) return false
        if (kindFilter === 'Lecture' && box.room.kind !== 'Lecture') return false
        if (kindFilter === 'Seminar' && box.room.kind !== 'Seminar') return false
        return true
      }),
    [facultyDisplayBoxes, kindFilter, yearFilter],
  )

  const facultyStats = useMemo(() => {
    return layout.faculties.map((name) => {
      const boxes = academicBoxes.filter((box) => box.faculty === name)
      const years = new Map<number, { agents: number; capacity: number }>()
      for (const box of boxes) {
        const current = years.get(box.yearIndex) ?? { agents: 0, capacity: 0 }
        current.agents += occupancy.get(box.room.id)?.length ?? 0
        current.capacity += box.room.capacity
        years.set(box.yearIndex, current)
      }
      const agents = boxes.reduce(
        (sum, box) => sum + (occupancy.get(box.room.id)?.length ?? 0),
        0,
      )
      const capacity = boxes.reduce((sum, box) => sum + box.room.capacity, 0)
      return { name, boxes, years, agents, capacity }
    })
  }, [academicBoxes, layout.faculties, occupancy])

  const focusAgents = focusedBox
    ? occupancy.get(focusedBox.room.id) ?? []
    : []
  const focusPlaced = useMemo(
    () => (focusScene ? placeFocusAgents(focusScene, focusAgents) : []),
    [focusAgents, focusScene],
  )

  const interactionLines = useMemo(
    () =>
      showRelations && focusedBox
        ? buildInteractions(
            focusPlaced,
            graphEdges,
            `${focusKey}:${focusedBox.room.id}`,
          )
        : [],
    [focusKey, focusPlaced, focusedBox, graphEdges, showRelations],
  )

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
          КАМПУС · 5 ФАКУЛЬТЕТОВ
        </text>
        <text x={OVERVIEW.x + 4} y={56} className="map-overview-subtitle">
          {placed.length > 0
            ? `${placed.length} агентов на местах · выберите факультет`
            : 'все агенты вне кампуса · выберите такт учебного дня'}
        </text>
        {facultyStats.map((stat, index) => {
          const x =
            OVERVIEW_CARD.x + index * (OVERVIEW_CARD.width + OVERVIEW_CARD.gap)
          const y = OVERVIEW_CARD.y
          const years = layout.years
          const maxYear = Math.max(
            1,
            ...years.map((year) => stat.years.get(year)?.agents ?? 0),
          )
          const active = stat.agents > 0
          return (
            <g
              key={stat.name}
              className="map-faculty-card"
              onClick={() => openFaculty(stat.name)}
            >
              <rect
                x={x}
                y={y}
                width={OVERVIEW_CARD.width}
                height={OVERVIEW_CARD.height}
                rx={12}
                fill={active ? '#f7fbff' : '#fafafa'}
                stroke={active ? '#7fb3d5' : '#cfd8dc'}
                strokeWidth={active ? 2 : 1.2}
              />
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + 42}
                textAnchor="middle"
                className="map-faculty-name"
              >
                {stat.name}
              </text>
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + 68}
                textAnchor="middle"
                className="map-faculty-count"
              >
                {stat.agents} / {stat.capacity}
              </text>
              {years.map((year, yearIndex) => {
                const data = stat.years.get(year) ?? { agents: 0, capacity: 0 }
                const ratio = Math.min(1, data.agents / Math.max(1, data.capacity))
                const barY = y + 100 + yearIndex * 78
                return (
                  <g key={year}>
                    <text x={x + 18} y={barY + 12} className="map-faculty-year">
                      {year} курс
                    </text>
                    <rect
                      x={x + 82}
                      y={barY}
                      width={112}
                      height={14}
                      rx={7}
                      fill="#e8eef3"
                    />
                    <rect
                      x={x + 82}
                      y={barY}
                      width={112 * ratio}
                      height={14}
                      rx={7}
                      fill={ratio > 0.75 ? '#2e86c1' : '#7fb3d5'}
                    />
                    <text
                      x={x + OVERVIEW_CARD.width - 18}
                      y={barY + 12}
                      textAnchor="end"
                      className="map-faculty-value"
                    >
                      {data.agents}
                    </text>
                  </g>
                )
              })}
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + OVERVIEW_CARD.height - 42}
                textAnchor="middle"
                className="map-faculty-open"
              >
                Открыть факультет →
              </text>
              <text
                x={x + OVERVIEW_CARD.width / 2}
                y={y + OVERVIEW_CARD.height - 20}
                textAnchor="middle"
                className="map-faculty-hint"
              >
                {stat.boxes.length} аудиторий · {maxYear} макс. в курсе
              </text>
            </g>
          )
        })}
      </g>
    )
  }, [facultyStats, layout.years, placed.length])

  const facultyLayer = useMemo(() => {
    return (
      <g>
        {faculty && (
          <text x={FACULTY_VIEW.x} y={30} className="map-faculty-heading">
            ФАКУЛЬТЕТ {faculty} · 5 КУРСОВ
          </text>
        )}
        {layout.years.map((year) => {
          const column = (year - 1) % FACULTY_VIEW.cols
          const row = Math.floor((year - 1) / FACULTY_VIEW.cols)
          const cellX =
            FACULTY_VIEW.x + column * (YEAR_CELL.width + YEAR_CELL.gapX)
          const cellY =
            FACULTY_VIEW.y + row * (YEAR_CELL.height + FACULTY_ROW_GAP)
          return (
            <text
              key={`year-${year}`}
              x={cellX + 2}
              y={cellY - 9}
              className="map-year-label"
            >
              {year} курс
            </text>
          )
        })}
        {visibleFacultyBoxes.map((box) => {
          const colors = ROOM_COLORS[box.room.kind] ?? ROOM_COLORS.Seminar
          const count = occupancyOf(box)
          const ratio = Math.min(1, count / Math.max(1, box.room.capacity))
          const active = count > 0
          const x = box.x
          const y = box.y
          return (
            <g
              key={box.room.id}
              className="map-room"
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
  }, [faculty, layout.years, occupancy, visibleFacultyBoxes])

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
      : level === 'faculty'
        ? `факультет ${faculty ?? ''}`
        : focusedBox
          ? roomLabel(focusedBox.room.id)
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
                    ? graphEdges === null
                      ? 'связи загружаются'
                      : contactsLabel(contactCount)
                    : 'связи скрыты'
                }`
              : `${placed.length} на местах`}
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
              onClick={() => openRoom(layout.corridorBox!)}
              title="Открыть коридор"
            >
              Холл · {corridorCount}
            </button>
          )}
          {level !== 'room' && layout.gymBox && (
            <button
              onClick={() => openRoom(layout.gymBox!)}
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
                className={level === 'faculty' ? 'active' : ''}
                onClick={() => {
                  setLevel('faculty')
                  setRoomId(null)
                }}
              >
                {faculty}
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
            Факультет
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
              {layout.faculties.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Курс
            <select
              value={yearFilter}
              disabled={level === 'campus'}
              onChange={(event) => {
                const value = event.target.value
                setYearFilter(value === 'all' ? 'all' : Number(value))
              }}
            >
              <option value="all">все</option>
              {layout.years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </label>
          <label>
            Зоны
            <select
              value={kindFilter}
              disabled={level !== 'faculty'}
              onChange={(event) => setKindFilter(event.target.value as KindFilter)}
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
          {level === 'faculty' && facultyLayer}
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
                  y={focusScene ? focusScene.height / 2 : 0}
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
